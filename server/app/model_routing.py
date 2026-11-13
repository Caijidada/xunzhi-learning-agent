"""Role-specific compatible models and secret-free, durable run configuration."""
import os
import json
from urllib.parse import urlsplit
from dataclasses import replace
from .domain import AppError

ROLES = {'prepare': 'lesson', 'regenerate': 'lesson', 'tutor': 'tutor', 'curriculum': 'planner', 'planner':'planner', 'lesson':'lesson', 'reviewer':'reviewer'}


def role_settings(settings, role):
    prefix = f'LLM_{role.upper()}_'
    return replace(settings,
        model=os.getenv(prefix + 'MODEL') or settings.model,
        base_url=(os.getenv(prefix + 'BASE_URL') or settings.base_url).rstrip('/'),
        api_key=os.getenv(prefix + 'API_KEY') or settings.api_key)


def freeze(store, job_id, settings, kind):
    role = ROLES.get(kind)
    if not role:
        return settings
    with store.connection() as db:
        db.execute('CREATE TABLE IF NOT EXISTS model_runs (job_id TEXT PRIMARY KEY, config TEXT NOT NULL)')
        row = db.execute('SELECT config FROM model_runs WHERE job_id=?', (job_id,)).fetchone()
        if row:
            config = json.loads(row[0])
        else:
            from .model_settings import ModelSettings
            registry = ModelSettings(settings)
            selected = registry.resolve(role)
            endpoint = urlsplit(selected.base_url)
            if endpoint.scheme not in {"http", "https"} or not endpoint.hostname or endpoint.username or endpoint.password or endpoint.query or endpoint.fragment:
                raise AppError("模型地址须为不含凭据和查询参数的 HTTP(S) 地址", "MODEL_CONFIG_INVALID", 400)
            # Only a credential reference is persisted; credentials may be rotated.
            credential = f'LLM_{role.upper()}_API_KEY' if os.getenv(f'LLM_{role.upper()}_API_KEY') else 'LLM_API_KEY'
            if role in registry.read(): credential = 'local:' + role
            config = dict(model=selected.model, base_url=selected.base_url,
                          timeout=selected.timeout, protocol=selected.protocol, credential=credential)
            db.execute('INSERT INTO model_runs VALUES (?, ?)', (job_id, json.dumps(config)))
    if config['credential'].startswith('local:'):
        from .model_settings import ModelSettings
        current = ModelSettings(settings).resolve(config['credential'].split(':',1)[1])
        if current.base_url != config['base_url']:
            raise AppError('此任务的服务地址已更改，请恢复原配置后续做', 'MODEL_CONFIG_CHANGED', 409)
        return replace(settings, model=config['model'], base_url=config['base_url'], timeout=config['timeout'], protocol=config.get('protocol','chat_completions'), api_key=current.api_key)
    key = (os.getenv(config['credential']) or '') if config['credential'] != 'LLM_API_KEY' else settings.api_key
    if config['credential'] != 'LLM_API_KEY' and not key:
        raise AppError('此任务使用的模型密钥配置已移除，请恢复该配置后重试', 'MODEL_NOT_CONFIGURED', 503)
    return replace(settings, model=config['model'], base_url=config['base_url'], timeout=config['timeout'], protocol=config.get('protocol','chat_completions'), api_key=key)
