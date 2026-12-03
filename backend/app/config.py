from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"
    max_answer_tokens: int = 2048
    embedding_provider: Literal["fastembed", "gemini"] = "fastembed"
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    gemini_api_key: str = ""
    gemini_embedding_model: str = "gemini-embedding-001"
    chroma_dir: str = "./chroma_data"
    chunk_size: int = 800
    chunk_overlap: int = 150
    top_k: int = 5
    max_upload_mb: int = 10
    frontend_origin: str = "http://localhost:3000"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
