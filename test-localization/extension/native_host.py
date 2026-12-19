# SPDX-License-Identifier: GPL-3.0-or-later
"""Register a profile-local native host, keeping the real message and storage code."""
import json
import os
from pathlib import Path
import shlex
import shutil
import sys

NAME = 'com.suifracti.study_translator'


def install(root):
    runtime = root / 'bridge'
    runtime.mkdir()
    source = Path(__file__).resolve().parents[2] / 'local-bridge'
    for module in source.glob('*.py'):
        if not module.name.startswith('test_'):
            shutil.copyfile(module, runtime / module.name)
    sys.path.insert(0, str(runtime))
    from study_translator import ORIGIN

    notes = root / 'notes'
    notes.mkdir()
    (runtime / 'bridge-config.json').write_text(json.dumps({'vault': str(notes)}))
    from study_settings import YomitanLibrary
    library = YomitanLibrary(runtime / 'bridge-config.json')
    library.save_settings({**library.settings(), 'directory': 'Words', 'deck': 'Study',
                           'model': 'Study', 'ankiEnabled': True,
                           'deckByKind': {'meaning': 'Study::Meaning', 'context': 'Study::Context'}})
    command = shlex.join([sys.executable, '-I', '-B', str(Path(__file__).resolve()), 'serve', str(runtime)])
    launcher = runtime / 'launch-host'
    launcher.write_text(f'#!/bin/sh\nexec {command} "$@"\n')
    launcher.chmod(0o700)
    hosts = root / 'profile' / 'NativeMessagingHosts'
    hosts.mkdir(parents=True)
    (hosts / f'{NAME}.json').write_text(json.dumps({
        'name': NAME, 'description': 'Study integration tests', 'type': 'stdio',
        'path': str(launcher), 'allowed_origins': [ORIGIN],
    }))


def serve(runtime):
    import urllib.request

    def offline(event, args):
        if event == 'socket.connect' and args[1] == ('127.0.0.1', 8766):
            return
        if event in ('socket.connect', 'subprocess.Popen', 'os.system', 'os.exec'):
            raise PermissionError('External services are disabled in integration tests')

    sys.addaudithook(offline)
    os.environ['HOME'] = str(runtime)
    sys.path.insert(0, str(runtime))
    # Only this temporary host may write to the fake AnkiConnect server.
    key = (runtime / 'test-key').read_text()
    original_request = urllib.request.Request

    class TestRequest(original_request):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.add_header('X-Study-Test', key)

    urllib.request.Request = TestRequest
    import study_translator
    (runtime / 'started').touch()
    sys.argv = [str(runtime / 'study_translator.py'), *sys.argv[3:]]
    return study_translator.main()


if __name__ == '__main__':
    if sys.argv[1] == 'install':
        install(Path(sys.argv[2]))
    elif sys.argv[1] == 'serve':
        sys.exit(serve(Path(sys.argv[2])))
