"""Report ComfyUI's resident models and release one on its render worker."""
import asyncio
from concurrent.futures import Future
from pathlib import Path
from uuid import uuid4

import torch
from aiohttp import web
from comfy import model_management as memory
from comfy.model_base import BaseModel
from server import PromptServer

NODE_CLASS_MAPPINGS = {}
routes = web.RouteTableDef()
FLAG = "prompt_maker_release"


def model_id(entry):
    if not hasattr(entry, "_prompt_maker_id"):
        entry._prompt_maker_id = uuid4().hex
    return entry._prompt_maker_id


def model_role(patcher):
    # One render model is held in parts. Say which part this is, so the page can name it in plain words.
    model = patcher.model
    if isinstance(model, BaseModel):
        return "main"
    if hasattr(model, "encode_token_weights"):
        return "text"
    if hasattr(model, "decode"):
        return "vae"
    return None


def model_name(patcher, role):
    kind = type(patcher.model).__name__
    factory = getattr(patcher, "cached_patcher_init", None)
    if factory and factory[1]:
        source = factory[1][0]
        paths = source if isinstance(source, (list, tuple)) else [source]
        names = [Path(p).name for p in paths if isinstance(p, (str, Path))]
        if names:
            files = " + ".join(names)
            return files if role else f"{files} · {kind}"
    return kind


@routes.get("/prompt-maker/memory")
async def inventory(request):
    models = []
    for entry in tuple(memory.current_loaded_models):
        patcher = entry.model
        if patcher is not None and entry.device.type != "cpu":
            role = model_role(patcher)
            models.append({"id": model_id(entry), "name": model_name(patcher, role), "role": role,
                           "bytes": entry.model_loaded_memory(), "device": str(entry.device)})
    return web.json_response({"models": models})


@torch.inference_mode()
def release_one(target):
    for i, entry in enumerate(memory.current_loaded_models):
        if getattr(entry, "_prompt_maker_id", None) == target:
            patcher = entry.model
            if patcher is None:
                break
            # High-VRAM launches normally keep evicted weights on the GPU.
            offload_device = patcher.offload_device
            try:
                patcher.offload_device = torch.device("cpu")
                if not entry.model_unload():
                    break
            finally:
                patcher.offload_device = offload_device
            memory.current_loaded_models.pop(i)
            memory.soft_empty_cache()
            return True
    return False


def enable_release(queue):
    # Comfy consumes /free flags between jobs on the render worker. Handle our
    # own flag there too, serialized with inference, cache cleanup and /free.
    if getattr(queue, "_prompt_maker_memory", False):
        return
    get_flags = queue.get_flags

    def worker_flags(reset=True):
        flags = get_flags(reset)
        if reset and FLAG in flags:
            target, result = flags.pop(FLAG)
            if result.set_running_or_notify_cancel():
                try:
                    result.set_result(release_one(target))
                except Exception as exc:
                    result.set_exception(exc)
        return flags

    queue.get_flags = worker_flags
    queue._prompt_maker_memory = True


@routes.post("/prompt-maker/memory/release")
async def release(request):
    if request.content_type != "application/json":
        raise web.HTTPUnsupportedMediaType()
    data = await request.json()
    target = data.get("id") if isinstance(data, dict) else None
    if not isinstance(target, str) or not target:
        raise web.HTTPBadRequest()
    queue = PromptServer.instance.prompt_queue
    result = Future()
    with queue.mutex:
        if queue.get_tasks_remaining() or FLAG in queue.flags:
            raise web.HTTPConflict(text="ComfyUI is busy. Try again when it finishes.")
        enable_release(queue)
        queue.set_flag(FLAG, (target, result))
    try:
        # A flag notification can arrive just before the worker starts waiting.
        deadline = asyncio.get_running_loop().time() + 60
        while not result.done():
            if asyncio.get_running_loop().time() >= deadline:
                raise web.HTTPServiceUnavailable(text="ComfyUI took too long to release the model.")
            with queue.not_empty:
                queue.not_empty.notify()
            await asyncio.sleep(0.1)
        if not result.result():
            raise web.HTTPConflict(text="This render model has already left memory.")
    finally:
        result.cancel()
    return web.json_response({"ok": True})


# The user may also have installed this extension in their custom_nodes folder.
server = PromptServer.instance
if not getattr(server, "_prompt_maker_memory_routes", False):
    for route in routes:
        server.routes.route(route.method, route.path)(route.handler)
    server._prompt_maker_memory_routes = True
