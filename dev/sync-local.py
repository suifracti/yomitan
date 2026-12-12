#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Sync source bytes to the daily extension and active bridge, never release packages."""
import argparse
import hashlib
import json
import os
import pathlib
import runpy
import subprocess
import sys
import tempfile

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / 'local-bridge'))
from bridge_files import hashes, is_runtime_source, runtime_sources

EXTENSION = pathlib.Path('/Users/apple/backup/english-study-extensions/yomitan')
RUNTIME = pathlib.Path.home() / 'Library/Application Support/EnglishStudyTranslator'
FROZEN = (pathlib.Path('/Users/apple/backup/english-study-extensions/local-bridge'),
          pathlib.Path('/Users/apple/backup/english-study-extensions/asbplayer'))
MANIFEST = pathlib.Path('ext/js/study/bridge-manifest.json')
WEB_DIR = pathlib.Path('ext/js/study')


def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args])


def generate_manifest(repo=REPO):
    path = pathlib.Path(repo) / MANIFEST
    path.parent.mkdir(parents=True, exist_ok=True)
    for relative, source in generated_contracts(repo).items():
        (pathlib.Path(repo) / relative).write_text(source)
    path.write_text(json.dumps(hashes(runtime_sources(pathlib.Path(repo) / 'local-bridge')), ensure_ascii=False, indent=4) + '\n')


def generated_contracts(repo):
    files = {WEB_DIR / name: source for name, source in web_contracts(repo).items()}
    assets = pathlib.Path(repo) / 'assets/study-review'
    if assets.is_dir():
        view = '# Generated from assets/study-review by dev/sync-local.py --manifest-only.\n'
        for name, filename in [('FRONT', 'front.html'), ('BACK', 'back.html'), ('CSS', 'card.css')]:
            view += f'{name} = {(assets / filename).read_text()!r}\n'
        files[pathlib.Path('local-bridge/study_review_view.py')] = view
    return files


LICENSE_HEADER = '''/*
 * Copyright (C) 2023-2026  Yomitan Authors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */'''


def web_contracts(repo):
    """Small static ES modules. Extension pages never fetch or parse a schema at runtime."""
    modules = {}
    def emit(filename, source, lines):
        head = LICENSE_HEADER + f'\n\n// Generated from local-bridge/{source.name} by dev/sync-local.py --manifest-only.\n'
        modules[filename] = head + '\n'.join(lines) + '\n'

    bridge = pathlib.Path(repo) / 'local-bridge'
    cards = bridge / 'study_cards.py'
    if cards.is_file():
        data = runpy.run_path(str(cards))
        rows = [f"    {{kind: {k!r}, label: {c.label!r}, stage: {c.stage}, "
                f"needs: {repr(c.needs) if c.needs else 'null'}, deck: {c.deck!r}}},"
                for k, c in data['CARDS'].items()]
        lines = ['export const CARD_CATALOG = /** @type {const} */ ([', *rows, ']);']
        for js, py in [('STAGE_LABELS', 'STAGE_NAMES'), ('MASTERY_LABELS', 'MASTERY_LABELS')]:
            fields = ', '.join(f'{k}: {v!r}' for k, v in data[py].items())
            lines.extend(['', 'export const ' + js + ' = /** @type {const} */ ({' + fields + '});'])
        emit('card-catalog.js', cards, lines)
    protocol = bridge / 'study_protocol.py'
    if protocol.is_file():
        routes = runpy.run_path(str(protocol))['DIRECT_ROUTES']
        emit('native-routes.js', protocol, ['export const NATIVE_ROUTES = /** @type {const} */ ({',
                                            *(f"    {action}: {route!r}," for action, route in routes.items()), '});'])
    sources = bridge / 'study_sources.py'
    if sources.is_file():
        data = runpy.run_path(str(sources))
        declarations = [f"export const YOUTUBE_HOSTS = new Set({list(data['YOUTUBE_HOSTS'])!r});",
                        f"export const VIDEO_QUERY_KEYS = {list(data['VIDEO_QUERY_KEYS'])!r};",
                        *(f"export const {key} = {data[key]!r};" for key in ('BILIBILI_HOST', 'FILE_DURATION_KEY'))]
        emit('media-rules.js', sources, ['\n\n'.join(declarations)])
    return modules


def tracked(repo, ref, directory):
    return git(repo, 'ls-tree', '-r', '--name-only', ref, '--', directory).decode().splitlines()


def atomic_bytes(path, data, default_mode):
    path.parent.mkdir(parents=True, exist_ok=True)
    mode = path.stat().st_mode & 0o777 if path.exists() else default_mode
    fd, name = tempfile.mkstemp(prefix='.sync-local-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
        os.chmod(name, mode)
        os.replace(name, path)
        if path.read_bytes() != data:
            raise ValueError('同步后字节读回不一致：' + str(path))
    finally:
        if os.path.exists(name):
            os.unlink(name)


def sync(repo=REPO, base='HEAD^', dry_run=False):
    repo = pathlib.Path(repo)
    for root in (EXTENSION, RUNTIME):
        if root.is_symlink() or any(root.resolve().is_relative_to(frozen.resolve()) for frozen in FROZEN):
            raise ValueError('拒绝写入发行包或重定向的安装目录。')
    modules = runtime_sources(repo / 'local-bridge')
    expected = hashes(modules)
    if json.loads((repo / MANIFEST).read_text()) != expected:
        raise ValueError('bridge-manifest 已过期，请先运行 --manifest-only 并提交。')
    if json.loads(git(repo, 'show', 'HEAD:' + MANIFEST.as_posix())) != expected:
        raise ValueError('桥清单与当前提交不同，请先提交改动再同步。')
    for relative, source in generated_contracts(repo).items():
        if (repo / relative).read_text() != source:
            raise ValueError(str(relative) + ' 已过期，请先运行 --manifest-only 并提交。')
    baseline = {pathlib.Path(path).name: git(repo, 'show', base + ':' + path)
                for path in tracked(repo, base, 'local-bridge')
                if is_runtime_source(path.removeprefix('local-bridge/'))}
    installed = runtime_sources(RUNTIME)
    for name in set(baseline) | set(installed):
        if name in baseline and installed.get(name) == baseline[name]:
            continue
        if name not in modules or installed.get(name) != modules[name]:
            raise ValueError('运行中的桥既不是上一个提交，也不是当前提交，未覆盖：' + name)
    writes = []
    for name, data in modules.items():
        destination = RUNTIME / name
        if destination.is_symlink():
            raise ValueError('桥模块含符号链接，未覆盖：' + name)
        if not destination.exists() or destination.read_bytes() != data:
            writes.append((destination, data, 0o600))
    old_ext = {path.removeprefix('ext/'): path for path in tracked(repo, base, 'ext')}
    changed_ext = set(git(repo, 'diff', '--name-only', base, 'HEAD', '--', 'ext').decode().splitlines())
    # Sync this batch's Git-owned files, leaving unrelated local UI changes and Chrome storage alone.
    for relative in tracked(repo, 'HEAD', 'ext'):
        if relative not in changed_ext:
            continue
        source = repo / relative
        if not source.is_file() or source.is_symlink():
            raise ValueError('扩展源码缺失或不是普通文件，未覆盖：' + relative)
        short = relative.removeprefix('ext/')
        destination = EXTENSION / short
        if destination.is_symlink():
            raise ValueError('扩展文件含符号链接，未覆盖：' + short)
        data = source.read_bytes()
        if data != git(repo, 'show', 'HEAD:' + relative):
            raise ValueError('扩展源码与当前提交不同，请先提交改动：' + short)
        if destination.is_file() and destination.read_bytes() == data:
            continue
        if destination.exists():
            old = git(repo, 'show', base + ':' + old_ext[short]) if short in old_ext else None
            if destination.read_bytes() != old:
                raise ValueError('日常扩展有非上一个提交的改动，未覆盖：' + short)
        writes.append((destination, data, 0o644))
    if dry_run:
        return [str(path) for path, _data, _mode in writes]
    # All comparisons above finish before either destination is changed.
    for path, data, mode in writes:
        atomic_bytes(path, data, mode)
    marker = RUNTIME / 'install-metadata.json'
    try:
        metadata = json.loads(marker.read_text())
    except (OSError, ValueError):
        metadata = {}
    files = metadata.setdefault('files', {})
    files.update({str(RUNTIME / name): value for name, value in expected.items()})
    binary = RUNTIME / 'apple-translate'
    if binary.is_file():
        files[str(binary)] = hashlib.sha256(binary.read_bytes()).hexdigest()
    metadata['sourceCommit'] = git(repo, 'rev-parse', 'HEAD').decode().strip()
    data = (json.dumps(metadata, ensure_ascii=False, indent=2) + '\n').encode()
    if not marker.is_file() or marker.read_bytes() != data:
        atomic_bytes(marker, data, 0o600)
    return [str(path) for path, _data, _mode in writes]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest-only', action='store_true', help='只更新源码中的桥清单和前端共用定义，不写安装目录')
    parser.add_argument('--dry-run', action='store_true', help='只检查并列出拟同步文件')
    args = parser.parse_args()
    if not (args.manifest_only or args.dry_run):
        # Real-verification cap (Vault AGENTS 3.1, ai-guard ship): enforced here so every AI on every computer is stopped.
        guard = pathlib.Path(__file__).resolve().parent.parent / '.ai-guard' / 'ai_guard.py'
        if guard.is_file() and subprocess.run([sys.executable, str(guard), 'ship'], cwd=guard.parent.parent).returncode:
            raise ValueError('ai-guard ship 拒绝部署：先请用户在日用扩展里确认（live ok），或记下免测原话（live waive）')
    if args.manifest_only:
        generate_manifest()
        print('桥清单和前端共用定义已更新；请随代码提交。')
    else:
        paths = sync(dry_run=args.dry_run)
        print(('拟同步' if args.dry_run else '已按字节同步并读回') + f' {len(paths)} 个文件；未触碰配置、学习数据和冻结发行包。')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
