"""Local model configuration. Secrets are stored separately from learning data."""
import json
import os
import threading
import tempfile
from pathlib import Path
from dataclasses import replace
from pydantic import BaseModel, Field
from typing import Literal
from urllib.parse import urlsplit
from .domain import AppError

_CONFIG_LOCK = threading.RLock()

ROLES = ('planner', 'lesson', 'tutor', 'reviewer')

class ModelConfig(BaseModel):
    model: str = Field(min_length=1, max_length=200)
    base_url: str = Field(min_length=1, max_length=500)
    api_key: str | None = Field(default=None, max_length=1000)
    protocol: Literal["chat_completions", "anthropic"] = "chat_completions"
    timeout: float = Field(default=90, ge=5, le=600)

class ModelSettings:
    def __init__(self, settings):
        self.settings = settings
        self.path = settings.data_dir / 'model-secrets.json'

    def read(self):
        if not self.path.exists(): return {}
        try: return json.loads(self.path.read_text())
        except (ValueError, OSError):
            raise AppError('模型配置文件无法读取，请恢复本地备份', 'CONFIG_UNAVAILABLE', 503)

    def resolve(self, role):
        from .model_routing import role_settings
        base = role_settings(self.settings, role)
        saved = self.read().get(role)
        return replace(base, **saved) if saved else base

    def public(self):
        return {role: {'model': (s := self.resolve(role)).model, 'base_url': s.base_url,
                       'timeout': s.timeout, 'protocol':s.protocol, 'configured': s.configured,
                       'has_key': bool(s.api_key)} for role in ROLES}

    def save(self, role, config):
        with _CONFIG_LOCK:
            return self._save(role,config)

    def _save(self, role, config):
        if role not in ROLES: raise AppError('未知任务角色')
        endpoint = urlsplit(config.base_url)
        if endpoint.scheme not in {'http','https'} or not endpoint.hostname or endpoint.username or endpoint.password or endpoint.query or endpoint.fragment:
            raise AppError('地址须为不含凭据和查询参数的 HTTP(S) 地址')
        if not config.model.strip(): raise AppError('模型名称不能为空')
        data = self.read()
        previous = self.resolve(role)
        # Changing destination never silently forwards an existing secret.
        if config.api_key is None and previous.base_url.rstrip('/') != config.base_url.rstrip('/'):
            raise AppError('更换服务地址时请重新填写密钥')
        data[role] = {'model':config.model.strip(), 'base_url':config.base_url.rstrip('/'),
                      'timeout':config.timeout, 'protocol':config.protocol, 'api_key': previous.api_key if config.api_key is None else config.api_key.strip()}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(prefix='model-config-',suffix='.tmp',dir=self.path.parent)
        temp=Path(name)
        try:
            with os.fdopen(fd,'w') as f:
                json.dump(data,f); f.flush(); os.fsync(f.fileno())
            os.chmod(temp,0o600)
            os.replace(temp,self.path)
        finally:
            temp.unlink(missing_ok=True)
        return self.public()
