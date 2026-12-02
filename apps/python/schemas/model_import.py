from pydantic import BaseModel, Field, field_validator

from intergrations.object_store import is_model_import_prefix


class ModelImportUploadResponse(BaseModel):
    object_key: str
    size_bytes: int
    #: sha256 (hex), computed as the bytes were written.
    checksum: str
    #: The user's file name, cleaned for display. Never part of a key.
    file_name: str


class ModelImportPresignRequest(BaseModel):
    model_config = {"extra": "forbid"}

    key_prefix: str = Field(
        ..., examples=["drafts/draft-1/imports/import-1/"]
    )

    @field_validator("key_prefix")
    @classmethod
    def is_an_import_prefix(cls, value: str) -> str:
        if not is_model_import_prefix(value):
            raise ValueError(
                "key_prefix must be 'drafts/<draftId>/imports/<importId>/'."
            )
        return value


class ModelImportPresignResponse(BaseModel):
    data_url: str
    #: sha256 (hex), re-hashed from the stored bytes.
    checksum: str


class ModelImportDeleteRequest(BaseModel):
    model_config = {"extra": "forbid"}

    key_prefix: str = Field(
        ..., examples=["drafts/draft-1/imports/import-1/"]
    )

    @field_validator("key_prefix")
    @classmethod
    def is_an_import_prefix(cls, value: str) -> str:
        if not is_model_import_prefix(value):
            raise ValueError(
                "key_prefix must be 'drafts/<draftId>/imports/<importId>/'."
            )
        return value


class ModelImportDeleteResponse(BaseModel):
    deleted: int
