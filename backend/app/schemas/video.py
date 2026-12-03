from typing import Literal
from pydantic import Field, field_validator, model_validator
from app.schemas.base import ApiModel

class VideoCreate(ApiModel):
    group_id: int = Field(gt=0)
    photo_ids: list[int]
    representative_photo_id: int
    style: Literal["drama", "animation", "cinematic", "funny", "natural"]
    prompt: str = ""
    caption: str = ""
    music: Literal["off", "default"] = "off"
    external_share_accepted: bool = False
    external_share_scope: Literal["all_photos"] | None = None

    @field_validator("photo_ids", mode="before")
    @classmethod
    def strict_photos(cls, value):
        from app.core.errors import AppError
        if (not isinstance(value, list) or not 3 <= len(value) <= 5
                or any(type(p) is not int or p <= 0 for p in value)):
            raise AppError(422, "INVALID_VIDEO_INPUT", "사진 3–5장을 선택해 주세요.")
        return value

    @field_validator("style", "music", mode="before")
    @classmethod
    def valid_options(cls, value, info):
        from app.core.errors import AppError
        allowed = ("drama", "animation", "cinematic", "funny", "natural") if info.field_name == "style" else ("off", "default")
        if value not in allowed:
            raise AppError(422, "INVALID_VIDEO_INPUT", "영상 분위기와 음악 설정을 확인해 주세요.")
        return value

    @field_validator("prompt", "caption", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_input(self):
        from app.core.errors import AppError
        if (not 3 <= len(self.photo_ids) <= 5 or len(set(self.photo_ids)) != len(self.photo_ids)
                or any(type(p) is not int or p <= 0 for p in self.photo_ids)
                or self.representative_photo_id not in self.photo_ids
                or len(self.prompt) > 200 or len(self.caption) > 80
                or any(ord(c) < 32 and c not in "\n\t" for c in self.prompt + self.caption)):
            raise AppError(422, "INVALID_VIDEO_INPUT", "같은 그룹 사진 3–5장과 대표 사진을 선택해 주세요.")
        return self
