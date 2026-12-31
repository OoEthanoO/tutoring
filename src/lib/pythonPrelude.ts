/**
 * Python that runs before the student's program, so that it behaves as it would on a computer.
 *
 * - Pyodide keeps one event loop running on the browser's own, which only works in browsers with
 *   JavaScript Promise Integration, lets time.sleep() run other tasks, and hides "no running event
 *   loop" mistakes. The worker has nothing else to do, so use Python's own loop and really wait.
 * - A program is the module __main__: @patch("__main__.x"), unittest.main() and get_type_hints()
 *   all look it up in sys.modules.
 */
export const PRELUDE = `
import asyncio, sys, time, types
from asyncio import base_events, events, runners
import _pyodide._importhook

if hasattr(time.sleep, "__wrapped__"):
    time.sleep = time.sleep.__wrapped__

class _Wait:
    """Stands in for the selector: no sockets can wake this loop, only its timers."""
    sleep = staticmethod(time.sleep)

    def select(self, timeout):
        self.sleep(3600 if timeout is None else timeout)
        return []

class _EventLoop(base_events.BaseEventLoop):
    def __init__(self):
        super().__init__()
        self._selector = _Wait()

    def _process_events(self, event_list):
        pass

    def _write_to_self(self):
        pass

class _EventLoopPolicy(events.BaseDefaultEventLoopPolicy):
    _loop_factory = _EventLoop

_browser_loop = asyncio.get_event_loop_policy().get_event_loop()
asyncio.set_event_loop_policy(_EventLoopPolicy())
asyncio.run = runners.run

# Its advice is to install packages with micropip, which cannot reach the network here.
_pyodide._importhook.REPODATA_PACKAGES_IMPORT_TO_PACKAGE_NAME = {}
_pyodide._importhook.STDLIBS = frozenset()

def _run_program(source):
    module = types.ModuleType("__main__")
    module.__file__ = "main.py"
    sys.modules["__main__"] = module
    sys.argv = ["main.py"]
    events._set_running_loop(None)
    try:
        exec(compile(source, "<your code>", "exec"), module.__dict__)
    except SystemExit as stopped:
        # exit() and sys.exit() end a program normally; they are not mistakes in it.
        if stopped.code is not None and not isinstance(stopped.code, int):
            print(stopped.code, file=sys.stderr)
    finally:
        events._set_running_loop(_browser_loop)

def _run_tests(names):
    import pytest
    sys.argv = ["pytest", "-v", *names]
    sys.executable = "python3"
    print("$", *sys.argv, flush=True)
    events._set_running_loop(None)
    try:
        return int(pytest.main(sys.argv[1:]))
    finally:
        events._set_running_loop(_browser_loop)
`;

/** Runs before the clock starts, only when pytest was loaded. No cache folder: it would outlive nothing here. */
export const PYTEST_SETUP = `
import os
os.environ["PYTEST_ADDOPTS"] = "-p no:cacheprovider"
os.environ["COLUMNS"] = "76"
import pytest
`;
