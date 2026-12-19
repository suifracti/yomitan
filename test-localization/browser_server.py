"""Loopback HTTP origin for Chromium tests that load extension modules."""
import functools
import http.server
import pathlib
import threading
from contextlib import contextmanager


class _Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


@contextmanager
def extension_server():
    directory = pathlib.Path(__file__).resolve().parents[1] / 'ext'
    handler = functools.partial(_Handler, directory=str(directory))
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()
