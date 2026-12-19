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
    import fcntl

    def offline(event, _args):
        if event in ('socket.connect', 'subprocess.Popen', 'os.system', 'os.exec'):
            raise PermissionError('External services are disabled in integration tests')

    sys.addaudithook(offline)
    os.environ['HOME'] = str(runtime)
    sys.path.insert(0, str(runtime))
    import study_library
    import study_translator
    from study_cards import REVIEW_FIELDS

    def fake_anki(action, params):
        if action == 'deckNames':
            return ['Study', 'Study::Meaning']
        if action == 'modelNames':
            return ['Study']
        if action == 'modelFieldNames':
            return REVIEW_FIELDS
        if action == 'getActiveProfile':
            return 'Test'
        with (runtime / 'anki.jsonl').open('a+') as log:
            fcntl.flock(log, fcntl.LOCK_EX)
            log.seek(0)
            notes = {i: json.loads(row) for i, row in enumerate(log, 100)}
            if action == 'addNote':
                log.write(json.dumps(params['note']) + '\n')
                log.flush()
                return 100 + len(notes)
            if action == 'findNotes':
                tag = params['query'].removeprefix('tag:')
                return [i for i, note in notes.items() if tag in note['tags']]
            if action == 'notesInfo':
                return [{'noteId': i, 'tags': notes[i]['tags'],
                         'fields': {k: {'value': v} for k, v in notes[i]['fields'].items()}}
                        for i in params['notes']]
            raise ValueError(f'Unsupported test Anki operation {action}')

    # Install the external boundary before study_settings binds its default argument.
    study_library.anki_call = fake_anki
    from study_settings import YomitanLibrary
    library = YomitanLibrary(runtime / 'bridge-config.json')
    if library.settings()['deck'] != 'Study':
        library.save_settings({**library.settings(), 'directory': 'Words', 'deck': 'Study',
                               'model': 'Study', 'deckByKind': {'meaning': 'Study::Meaning'}})
    (runtime / 'started').touch()
    sys.argv = [str(runtime / 'study_translator.py'), *sys.argv[3:]]
    return study_translator.main()


if __name__ == '__main__':
    if sys.argv[1] == 'install':
        install(Path(sys.argv[2]))
    elif sys.argv[1] == 'serve':
        sys.exit(serve(Path(sys.argv[2])))
