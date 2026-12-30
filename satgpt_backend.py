"""Single HTTP entry point. Business logic and resources stay in each module."""
from contextlib import AsyncExitStack, asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from basic import server as basic
from database import workspace_api
from harness.app import server as harness
from harness.app.identity import PrivateRoutes


@asynccontextmanager
async def lifespan(app: FastAPI):
    # ExitStack unwinds Basic too if Harness initialization fails.
    async with AsyncExitStack() as stack:
        await stack.enter_async_context(basic.lifespan(app))
        await stack.enter_async_context(harness.lifespan(app))
        yield


app = FastAPI(title="SatGPT API", version="1.0.0", lifespan=lifespan)
app.add_middleware(PrivateRoutes)
app.include_router(basic.router)
app.include_router(workspace_api.router)
app.include_router(harness.router)


@app.exception_handler(SQLAlchemyError)
async def database_unavailable(request, exception):
    return JSONResponse({"detail": {"code": "database_unavailable", "message": "Task storage unavailable."}},
                        status_code=503, headers={"Retry-After": "3", "Cache-Control": "private, no-store"})


def component_status(request: Request) -> dict:
    return {
        "basic": bool(getattr(request.app.state, "basic_initialized", False)),
        "harness": bool(getattr(request.app.state, "harness_initialized", False)
                        and getattr(getattr(request.app.state, "controller", None), "healthy", False)),
    }


@app.get("/health")
async def health(request: Request):
    # Preserve the legacy Basic fields and the unique Harness fields.
    basic_health, harness_health = await basic.health(), harness.health(request)
    modules = component_status(request)
    return {
        **harness_health, **basic_health,
        "status": "ok" if all(modules.values()) and basic.gee_service.initialized else "degraded",
        "modules": modules,
        "basic": basic_health, "harness": harness_health,
    }


@app.get("/readyz")
async def readiness(request: Request):
    modules = component_status(request)
    ready = all(modules.values())
    # Readiness measures local lifecycle completion, not model/GEE availability.
    return JSONResponse({"status": "ready" if ready else "degraded", **modules},
                        status_code=200 if ready else 503)
