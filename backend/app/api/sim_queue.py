"""API điều phối Pool 10 Simulator + Hàng đợi Agent."""
from fastapi import APIRouter
from pydantic import BaseModel

from ..services import sim_queue

router = APIRouter(prefix="/api/sim", tags=["simulators"])


class SimJobItem(BaseModel):
    case: str = "default"
    device: str = ""
    app_pkg: str = ""
    direction: str = "up"
    max_steps: int = 20


class EnqueueReq(BaseModel):
    jobs: list[SimJobItem] = []


@router.get("/status")
def sim_status():
    return sim_queue.status()


@router.post("/enqueue")
def sim_enqueue(req: EnqueueReq):
    return sim_queue.enqueue([j.model_dump() for j in req.jobs])


@router.post("/stop")
def sim_stop():
    return sim_queue.stop_all()


@router.post("/clear")
def sim_clear():
    return sim_queue.clear_finished()
