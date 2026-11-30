from typing import Generator
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, Session
from app.core.config import settings
from app.core.logging import logger

def _init_engine():
    db_url = settings.DATABASE_URL
    conn_args = {}
    if db_url.startswith("sqlite"):
        conn_args["check_same_thread"] = False
    elif "postgres" in db_url:
        conn_args["connect_timeout"] = 3

    eng = create_engine(
        db_url,
        echo=settings.DATABASE_ECHO,
        connect_args=conn_args,
        pool_pre_ping=True,
    )

    # Academic demo / local fallback: If PostgreSQL is unreachable, fall back to SQLite
    if "postgres" in db_url and settings.ENVIRONMENT != "production":
        try:
            with eng.connect() as conn:
                conn.execute(text("SELECT 1"))
        except Exception as exc:
            logger.warning(
                f"PostgreSQL connection to {db_url.split('@')[-1] if '@' in db_url else 'configured host'} failed: {type(exc).__name__}. "
                "Falling back to local SQLite database (sqlite:///./apishield.db) for academic demonstration."
            )
            return create_engine(
                "sqlite:///./apishield.db",
                echo=settings.DATABASE_ECHO,
                connect_args={"check_same_thread": False},
                pool_pre_ping=True,
            )

    return eng


engine = _init_engine()

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
    expire_on_commit=False,
)


def get_db() -> Generator[Session, None, None]:
    """Dependency that yields a database session and safely closes it with rollback on exception."""
    db = SessionLocal()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def check_db_ready() -> bool:
    """Check whether database connection is alive and ready."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception as exc:
        logger.error(f"Database readiness check failed: {type(exc).__name__}")
        return False
