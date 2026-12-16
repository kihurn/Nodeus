"""Nodeus data layer: read LibreNMS and NetBox, cache, and combine. No web code here.
The one write (a NetBox location) lives alone in netbox_write.py.

Used by the dashboard server, and later by the `nodeus` CLI:

    from nodeus_data import Cache
    cache = Cache(); cache.refresh(); cache.view["devices"]
"""
from .cache import Cache
from .model import build, trace

__all__ = ["Cache", "build", "trace"]
