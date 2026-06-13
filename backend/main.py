from __future__ import annotations

import json
import types
import uuid
from typing import List, Optional

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session as DBSession

import models
from database import Base, SessionLocal, engine, get_db
from rag import COLLECTION_NAME, NO_INFO_RESPONSE, RAGEngine, get_rag_engine

Base.metadata.create_all(bind=engine)

app = FastAPI(title="Asistente Jurídico Ecuador", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Schemas ───────────────────────────────────────────────────────────────────


class ChatRequest(BaseModel):
    query: str
    session_id: str
    case_id: str


class CaseCreate(BaseModel):
    title: str
    description: Optional[str] = None


class MessageOut(BaseModel):
    id: int
    session_id: str
    role: str
    content: str
    cited_articles: Optional[list] = None
    created_at: str

    class Config:
        from_attributes = True


class SessionOut(BaseModel):
    id: str
    case_id: str
    created_at: str

    class Config:
        from_attributes = True


class CaseOut(BaseModel):
    id: str
    title: str
    description: Optional[str]
    created_at: str

    class Config:
        from_attributes = True


# ── Chat SSE ──────────────────────────────────────────────────────────────────


@app.post("/api/chat")
async def chat(
    request: ChatRequest,
    db: DBSession = Depends(get_db),
    rag: RAGEngine = Depends(get_rag_engine),
):
    session = db.query(models.Session).filter(models.Session.id == request.session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Sesión no encontrada")

    case = db.query(models.Case).filter(models.Case.id == request.case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Caso no encontrado")

    history_messages = (
        db.query(models.Message)
        .filter(models.Message.session_id == request.session_id)
        .order_by(models.Message.id)
        .all()
    )
    # Snapshot a objetos planos: la sesión `db` se cierra antes de que
    # el generador event_stream() se consuma, por lo que no se pueden
    # acceder atributos de objetos ORM expirados desde dentro del generador.
    history_snap = [
        types.SimpleNamespace(role=m.role, content=m.content)
        for m in history_messages
    ]

    chunks, best_distance, cited_articles = rag.retrieve_with_articles(request.query)
    score = rag.distance_to_score(best_distance)

    # Persistir mensaje del usuario con el db del endpoint (aún activo aquí).
    user_msg = models.Message(
        session_id=request.session_id,
        role="user",
        content=request.query,
        cited_articles=[],
    )
    db.add(user_msg)
    db.commit()

    def event_stream():
        # Sesión propia del generador: la sesión outer se cierra cuando
        # chat() retorna el StreamingResponse, antes de que este generador corra.
        db_stream = SessionLocal()
        try:
            full_response = ""
            articles_to_save = cited_articles if score >= 0.65 else []

            if not chunks or score < 0.65:
                payload = json.dumps({"type": "token", "content": NO_INFO_RESPONSE})
                yield f"data: {payload}\n\n"
                full_response = NO_INFO_RESPONSE
            else:
                for token in rag.stream_answer(request.query, chunks, history_snap):
                    full_response += token
                    payload = json.dumps({"type": "token", "content": token})
                    yield f"data: {payload}\n\n"

            assistant_msg = models.Message(
                session_id=request.session_id,
                role="assistant",
                content=full_response,
                cited_articles=articles_to_save,
            )
            db_stream.add(assistant_msg)
            db_stream.commit()
            db_stream.refresh(assistant_msg)

            done_payload = json.dumps(
                {
                    "type": "done",
                    "cited_articles": articles_to_save,
                    "message_id": assistant_msg.id,
                }
            )
            yield f"data: {done_payload}\n\n"
        finally:
            db_stream.close()

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ── Cases ─────────────────────────────────────────────────────────────────────


@app.get("/api/cases", response_model=List[CaseOut])
def list_cases(db: DBSession = Depends(get_db)):
    cases = db.query(models.Case).order_by(models.Case.created_at.desc()).all()
    return [
        CaseOut(
            id=c.id,
            title=c.title,
            description=c.description,
            created_at=c.created_at.isoformat(),
        )
        for c in cases
    ]


@app.post("/api/cases", response_model=CaseOut, status_code=201)
def create_case(body: CaseCreate, db: DBSession = Depends(get_db)):
    case = models.Case(
        id=str(uuid.uuid4()),
        title=body.title,
        description=body.description,
    )
    db.add(case)
    db.commit()
    db.refresh(case)
    return CaseOut(
        id=case.id,
        title=case.title,
        description=case.description,
        created_at=case.created_at.isoformat(),
    )


# ── Sessions ──────────────────────────────────────────────────────────────────


@app.get("/api/cases/{case_id}/sessions", response_model=List[SessionOut])
def list_sessions(case_id: str, db: DBSession = Depends(get_db)):
    case = db.query(models.Case).filter(models.Case.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Caso no encontrado")
    sessions = (
        db.query(models.Session)
        .filter(models.Session.case_id == case_id)
        .order_by(models.Session.created_at.desc())
        .all()
    )
    return [
        SessionOut(id=s.id, case_id=s.case_id, created_at=s.created_at.isoformat())
        for s in sessions
    ]


@app.post("/api/cases/{case_id}/sessions", response_model=SessionOut, status_code=201)
def create_session(case_id: str, db: DBSession = Depends(get_db)):
    case = db.query(models.Case).filter(models.Case.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Caso no encontrado")
    session = models.Session(id=str(uuid.uuid4()), case_id=case_id)
    db.add(session)
    db.commit()
    db.refresh(session)
    return SessionOut(
        id=session.id, case_id=session.case_id, created_at=session.created_at.isoformat()
    )


# ── Messages ──────────────────────────────────────────────────────────────────


@app.get("/api/sessions/{session_id}/messages", response_model=List[MessageOut])
def list_messages(session_id: str, db: DBSession = Depends(get_db)):
    session = db.query(models.Session).filter(models.Session.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Sesión no encontrada")
    messages = (
        db.query(models.Message)
        .filter(models.Message.session_id == session_id)
        .order_by(models.Message.id)
        .all()
    )
    return [
        MessageOut(
            id=m.id,
            session_id=m.session_id,
            role=m.role,
            content=m.content,
            cited_articles=m.cited_articles,
            created_at=m.created_at.isoformat(),
        )
        for m in messages
    ]


# ── Health ────────────────────────────────────────────────────────────────────


@app.get("/api/health")
def health(rag: RAGEngine = Depends(get_rag_engine)):
    count = rag._collection.count()
    return {
        "status": "ok",
        "collection": COLLECTION_NAME,
        "chunks": count,
        "ready": count > 0,
    }
