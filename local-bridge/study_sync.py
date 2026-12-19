#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Small, note-local manual favorite/card and two-way Anki sync helpers."""
import copy
import datetime
import hashlib
import html
import json
import pathlib
import re
import urllib.parse

from study_cards import AUDIO_KINDS, CARDS, CARD_STAGES, KIND_LABELS, MASTERY_LABELS, STAGE_NAMES, card_key, linked_note_ids

SYNC_KEYS = ('sentence', 'meaning', 'translation', 'title', 'url')
BLOCK_START = '<!-- study-sync-fields:start -->'
BLOCK_END = '<!-- study-sync-fields:end -->'
BLOCK_RE = re.compile(re.escape(BLOCK_START) + r'\n(.*?)\n' + re.escape(BLOCK_END), re.S)
ANNOTATION = re.compile(r'<!-- study-sync-v1:(.*?) -->', re.S)


def sync_profile(anki, expected):
    """Older AnkiConnect installations may not report a profile name."""
    try:
        current = anki('getActiveProfile', {})
    except Exception:
        current = None
    current = current if isinstance(current, str) else ''
    if not expected or current == expected:
        return current, ''
    reason = 'Anki 现在开着另一个账户' if current else '没能确认当前 Anki 账户'
    return current, f'{reason}。请在 Anki 打开「{expected}」再同步；原笔记和卡片没有改动。'


def orphan_account_key(profile):
    return hashlib.sha256(profile.encode()).hexdigest()[:32] if profile else ''


def ignored_anki_notes(cache, profile, *, add=()):
    path = pathlib.Path(cache) / 'anki-ignored.json'
    by_account = json.loads(path.read_text()) if path.exists() else []
    if isinstance(by_account, list):
        by_account = {'': by_account}
    key = orphan_account_key(profile)
    scoped = set(by_account.get(key, []))
    if add:
        scoped.update(add)
        by_account[key] = sorted(scoped)
        path.write_text(json.dumps(by_account))
    return scoped | set(by_account.get('', []))


def _compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c').replace('>', '\\u003e')


def _record_cards(record):
    if record.get('cards'):
        return [{'id': c['id'], 'front': c['front'], 'back': c['back'], **({'kind': c['kind']} if c.get('kind') else {})} for c in record['cards']]
    if record.get('noteId'):
        legacy = record.get('legacyCard', {})
        entry = record['entry']
        back = legacy.get('back', '\n'.join(filter(None, (entry.get('meaning', ''), entry.get('translation', '')))))
        return [{'id': 'legacy', 'front': legacy.get('front', entry['word']), 'back': back}]
    return []


def _unquote(value):
    if value.strip() == '（未填写）': return ''
    value = '\n'.join(line[2:] if line.startswith('> ') else line for line in value.strip().splitlines())
    return html.unescape(re.sub(r'\\([\\`*_{}\[\]()#!|])', r'\1', value)).strip()


FIELD_LABELS = {'sentence':'原句', 'meaning':'本句含义', 'translation':'原句译文', 'title':'来源标题', 'url':'来源网址'}


def _read_block(content):
    if content.startswith('```study-sync-json\n'):
        return json.loads(content[len('```study-sync-json\n'):-len('\n```')])
    values = {}
    for key, label in FIELD_LABELS.items():
        match = re.search(r'^#### ' + label + r'\n\n(.*?)(?=^#### |^<!-- study-sync-card:|\Z)', content, re.M | re.S)
        if not match: raise ValueError('同步内容缺少“' + label + '”段落；未自动覆盖。')
        values[key] = _unquote(match[1])
    favorite = re.search(r'^#### 收藏\n\n(.*?)(?=^#### |^<!-- study-sync-card:|\Z)', content, re.M | re.S)
    if favorite:
        star = _unquote(favorite[1])
        if star not in ('是', '否'): raise ValueError('收藏请填写“是”或“否”。')
        values['favorite'] = star == '是'
    cards = []
    for match in re.finditer(r'<!-- study-sync-card:([a-f0-9]{32}|legacy) -->\n(.*?)(?=^<!-- study-sync-card:|\Z)', content, re.M | re.S):
        card = {'id': match[1]}
        for key, label in [('front','问题'), ('back','答案')]:
            text = re.search(r'^##### ' + label + r'\n\n(.*?)(?=^##### |\Z)', match[2], re.M | re.S)
            if not text: raise ValueError('复习卡缺少问题或答案段落。')
            card[key] = _unquote(text[1])
        cards.append(card)
    values['cards'] = cards
    return values


def local_fields(record, body):
    values = {k: record['entry'].get(k, '') for k in SYNC_KEYS}
    values['favorite'] = bool(record.get('favorite', False))
    values['mastery'] = record.get('mastery', '')
    cards = _record_cards(record)
    match = BLOCK_RE.search(body)
    if body.count(BLOCK_START) != (1 if match else 0) or body.count(BLOCK_END) != (1 if match else 0):
        raise ValueError('同步内容区域重复或不完整；未覆盖。')
    if match:
        parsed = _read_block(match[1])
        if not isinstance(parsed, dict) or set(parsed) - set(SYNC_KEYS) - {'cards','favorite'} or any(not isinstance(parsed.get(k), str) for k in SYNC_KEYS):
            raise ValueError('同步内容字段无效；未覆盖。')
        values.update({k: parsed[k] for k in SYNC_KEYS})
        values['favorite'] = parsed.get('favorite', values['favorite'])
        edited = parsed.get('cards', [])
        if not isinstance(edited, list): raise ValueError('复习卡内容无效。')
        by_id = {}
        for card in edited:
            if not isinstance(card, dict) or set(card) != {'id','front','back'} or not all(isinstance(card.get(k),str) for k in card) or card['id'] in by_id:
                raise ValueError('复习卡同步内容无效。')
            by_id[card['id']] = card
        if set(by_id) - {c['id'] for c in cards}: raise ValueError('发现未知复习卡；新增卡片请用“再加一张”。')
        for card in cards:
            if card['id'] in by_id: card.update(by_id[card['id']])
    values['cards'] = cards
    return values


def with_local_fields(body, values):
    from study_library import paragraph
    content = '### 同步内容\n\n修改下列内容会更新关联卡片；上方保留保存时的学习过程。\n\n'
    if any(card.get('kind') in AUDIO_KINDS for card in values.get('cards', [])):
        content += '原声卡只同步问题和答案。要改原声卡的字幕、译文或来源，请直接在 Anki 里改。\n\n'
    for key, label in FIELD_LABELS.items():
        content += '#### ' + label + '\n\n' + paragraph(values.get(key, '')) + '\n\n'
    content += '#### 收藏\n\n> ' + ('是' if values.get('favorite') else '否') + '\n\n'
    if values.get('mastery') in MASTERY_LABELS:
        content += '#### 掌握程度\n\n> ' + MASTERY_LABELS[values['mastery']] + '（制卡时自评；在这里修改不会同步）\n\n'
    for index, card in enumerate(values.get('cards', []), 1):
        kind = card.get('kind', '')
        label = ' · ' + KIND_LABELS[kind] + '（' + STAGE_NAMES[CARD_STAGES[kind]] + '）' if kind in KIND_LABELS and kind in CARD_STAGES else ''
        content += '<!-- study-sync-card:' + card['id'] + ' -->\n#### 复习卡 ' + str(index) + label + '\n\n'
        for key, label in [('front','问题'),('back','答案')]:
            content += '##### ' + label + '\n\n' + paragraph(card[key]) + '\n\n'
    block = BLOCK_START + '\n' + content.rstrip() + '\n' + BLOCK_END
    matches = list(BLOCK_RE.finditer(body))
    if len(matches) > 1 or body.count(BLOCK_START) != len(matches) or body.count(BLOCK_END) != len(matches):
        raise ValueError('同步内容区域不完整；未覆盖。')
    return body[:matches[0].start()] + block + body[matches[0].end():] if matches else body.rstrip() + '\n\n' + block + '\n'


def definition_field(answer, values):
    sections = [('answer', '', answer), ('meaning', '本句含义', values.get('meaning','')), ('translation','原句译文',values.get('translation',''))]
    return ''.join('<div data-study-sync="' + key + '">' + (label + '<br>' if label else '') + _field_html(value) + '</div>' for key,label,value in sections if value or key == 'answer')


def _definition_section(value, key):
    return re.search(r'<div\s+data-study-sync=[\"\x27]' + key + r'[\"\x27]\s*>(.*?)</div>', value or '', re.I | re.S)


def parse_definition(value, fallback):
    sections = {}
    for key, label in [('answer',''),('meaning','本句含义'),('translation','原句译文')]:
        match = _definition_section(value, key)
        if match:
            text = _plain(match[1])
            if label and text.startswith(label): text = text[len(label):].lstrip('\n :：')
            sections[key] = text
    if not sections: return {'answer': _plain(value), **{k:fallback.get(k,'') for k in ('meaning','translation')}}
    return {'answer': sections.get('answer',''), **{k:sections.get(k,fallback.get(k,'')) for k in ('meaning','translation')}}


def _field_html(value):
    return html.escape(value or '').replace('\n', '<br>')


def _plain(value):
    value = re.sub(r'(?i)<br\s*/?>', '\n', value or '')
    value = re.sub(r'<!--.*?-->', '', value, flags=re.S)
    return html.unescape(re.sub(r'<[^>]*>', '', value)).strip()


QUESTION_CLIP = re.compile(r'<span data-study-clip="[^"]*"></span>$')


def question_field(question, audio=None):
    value = _field_html(question)
    if audio is None:
        return value
    clip = re.fullmatch(r'\[sound:([^\[\]/\\:\x00-\x1f]+)\]', audio)
    return value + '<span data-study-clip="' + (html.escape(clip[1], quote=True) if clip else '') + '"></span>'


NOTE_LINK = re.compile(r'<a\b([^>]+)>\s*学习过程笔记\s*</a>', re.I)
SOURCE_TIME = re.compile(r'<br\s*/?>视频位置：([0-9]{1,6}) 秒\s*$', re.I)


def note_origin(raw):
    link = NOTE_LINK.search(raw)
    if not link: return {}
    attrs = {k.lower(): html.unescape(v) for k, _, v in re.findall(r"""\s(href|data-study-(?:word|target|record|sense|gloss|lemma))\s*=\s*(["'])(.*?)\2""", link[1], re.I | re.S)}
    href = attrs.get('href', '')
    if not href.startswith('obsidian://open?'): return {}
    query = urllib.parse.parse_qs(href.partition('?')[2])
    return {**{k.removeprefix('data-study-'): v for k, v in attrs.items() if k != 'href'},
            'vault': query.get('vault', [''])[0], 'file': query.get('file', [''])[0]}


def source_field(lib, record, values, previous=None):
    source = _field_html(values.get('title', ''))
    attrs = ''
    if lib.language == 'en':
        # Only new cards get new markers; reconciling an old card is not a migration.
        entry = record['entry']
        markers = {'word': entry['word'], 'target': lib.target_id, 'record': record['id']}
        if entry.get('sense'):
            markers.update(sense=entry['sense']['key'], gloss=entry['sense']['gloss'], lemma=entry.get('lemma'))
        elif entry.get('groupByLemma'):
            markers['lemma'] = entry['lemma']
        for key, value in markers.items():
            if value and (previous is None or previous.get(key)):
                attrs += f' data-study-{key}="{html.escape(value, quote=True)}"'
    source += '<br><a href="' + html.escape(lib.open_url(record['id']), quote=True) + '"' + attrs + '>学习过程笔记</a>'
    if 'videoTime' in record['entry']:
        source += f'<br>视频位置：{record["entry"]["videoTime"]} 秒'
    return source


def parse_source(value, fallback):
    match = ANNOTATION.search(value or '')
    meta = {}
    if match:
        try:
            meta = json.loads(match.group(1))
        except json.JSONDecodeError:
            raise ValueError('Anki 来源字段的同步标记损坏；未覆盖。') from None
        if not isinstance(meta, dict) or set(meta) != {'meaning', 'translation'} or any(not isinstance(v, str) for v in meta.values()):
            raise ValueError('Anki 来源字段的同步标记无效；未覆盖。')
    no_link = re.sub(r'(?is)<a\b[^>]*>.*?</a>', '', SOURCE_TIME.sub('', value or ''))
    no_link = ANNOTATION.sub('', no_link)
    title = _plain(no_link).split('\n')[0]
    return {'title': title,
            'meaning': meta.get('meaning', fallback.get('meaning', '')),
            'translation': meta.get('translation', fallback.get('translation', ''))}


def default_card_kind(entry):
    return 'context' if entry.get('sentence','').strip().casefold() != entry.get('word','').strip().casefold() and entry.get('sentence') else 'meaning'


def card_target(lib, card):
    target = lib.target_details()
    decks = getattr(lib, 'deck_by_kind', {})
    active = getattr(lib, 'new_card_defaults', {})
    decks = active.get('deckByKind', decks)
    kind = card.get('kind')
    route = CARDS[kind].deck if kind in CARDS else kind
    requested = card.get('deck') or decks.get(kind) or decks.get(route) or active.get('deck') or lib.deck
    target['deck'] = requested
    target['targetId'] = lib.target_id
    return target


def _actual_deck(lib, note_info, fallback):
    ids = note_info.get('cards', []) if isinstance(note_info, dict) else []
    if not isinstance(ids, list) or not ids:
        return fallback
    info = lib.anki('cardsInfo', {'cards': ids})
    if not isinstance(info, list) or not info or any(not isinstance(x, dict) or not isinstance(x.get('deckName'), str) for x in info):
        raise ValueError('Anki 卡片牌组读回无效；没有移动卡片。')
    decks = {item['deckName'] for item in info}
    return next(iter(decks)) if len(decks) == 1 else '多个实际牌组'


def favorite(lib, p):
    if p.get('entry') and p['entry'].get('language', 'en') != lib.language:
        raise ValueError('收藏请求的语言与目的地不同。')
    ident = p.get('id') or __import__('study_library').entry_id(p['entry'])
    existing = True
    try:
        r, body, version = lib.read(ident)
    except FileNotFoundError:
        existing = False
        if not p.get('favorite') and p.get('entry'):
            # A cancelled offline favorite may never have reached this library. Acknowledge
            # the absent state without creating a placeholder note or touching Anki.
            return {'id': ident, 'entry': p['entry'], 'favorite': False,
                    'learningState': 'favorite-only', 'syncState': 'missing',
                    'version': '', 'path': '', 'openUrl': '', 'vaultSaved': False,
                    'ankiState': 'saved', 'noteId': None}
        if not p.get('favorite') or not p.get('entry'):
            raise ValueError('找不到要取消收藏的学习记录。') from None
        e = p['entry']
        if e.get('language', lib.language) != lib.language:
            raise ValueError('语言与保存目的地不同。')
        grouped = lib.group_words
        heading = '###' if grouped else '##'
        r = {'id': ident, 'entry': e, 'ankiState': 'saved', 'noteId': None,
             'created': datetime.datetime.now().astimezone().isoformat(),
             'learningState': 'favorite-only'}
        if lib.target_id:
            r['targetId'] = lib.target_id
            r['savedTarget'] = lib.target_details()
        body = (f'\n## 语境 · {__import__("study_library").safe_markdown(e["title"] or e["sentence"][:80])}\n' if grouped
                else f'\n# {__import__("study_library").safe_markdown(e["word"])}\n')
        body += '\n[[' + str(lib.relative) + '/语境词库|语境词库]]\n\n'
        body += __import__('study_library').source_line(e) + '\n'
        body += f'{heading} 原句\n\n{__import__("study_library").paragraph(e["sentence"])}\n\n'
        for label, key in [('含义（保存时的解释）','meaning'), ('译文','translation'), ('补充语境','context'), ('来源标题','title'), ('来源网址','url')]:
            if e.get(key): body += f'{heading} {label}\n\n{__import__("study_library").paragraph(e[key])}\n\n'
        body += f'{heading} 收藏\n\n仅收藏语境，尚未确认复习卡。\n'
    if p.get('targetId') and r.get('targetId', lib.target_id) != p['targetId']:
        raise ValueError('记录目标与请求目标不同；未改投。')
    r['favorite'] = p['favorite']
    values = local_fields(r, body)
    values['favorite'] = p['favorite']
    body = with_local_fields(body, values)
    if not existing and p['favorite']:
        r['learningState'] = 'favorite-only'
    # Unstarring is metadata-only and never removes the note.
    lib.write(r, body, version if existing else None)
    return lib.result(ident)


def update(lib, p):
    r, body, version = lib.read(p['id'])
    proposed_word = p.get('entry', {}).get('word', r['entry']['word'])
    if proposed_word.casefold() != r['entry']['word'].casefold():
        raise ValueError('另一个单词必须保存为自己的学习记录；未替换原对象。')
    if p.get('targetId') and r.get('targetId', lib.target_id) != p['targetId']:
        raise ValueError('记录目标与请求目标不同；未改投。')
    values = local_fields(r, body)
    current = {**r['entry'], **{k: values[k] for k in SYNC_KEYS}}
    proposed = p.get('entry', {})
    if any(current.get(k) not in (v, proposed[k]) for k, v in p.get('ifUnchanged', {}).items()):
        raise ValueError('笔记已在别处修改；没有覆盖，改动留待核对。')
    proposed = {**{k: v for k, v in p.get('fillMissing', {}).items() if v and not current.get(k)}, **proposed}
    changes = {k: v for k, v in proposed.items() if v != current.get(k)}
    r['entry'].update(changes)
    if set(changes) & set(SYNC_KEYS):
        values.update({k:r['entry'].get(k, '') for k in SYNC_KEYS if k in changes})
        body = with_local_fields(body, values)
    other_changes = {k:v for k,v in changes.items() if k not in SYNC_KEYS and v}
    if other_changes:
        body += '\n## 后续学习补充\n\n'
        for key, value in other_changes.items():
            body += key + '：\n\n' + __import__('study_library').paragraph(value) + '\n\n'
    seen = r.setdefault('turnIds', [])
    added_turn = False
    heading = '###' if lib.group_words else '##'
    for turn in p.get('turns', []):
        if turn['id'] in seen: continue
        seen.append(turn['id'])
        added_turn = True
        label = '理解反馈' if turn.get('kind') == 'feedback' else ('翻译过程' if turn.get('mode') == 'translate' else '学习过程')
        body += f'\n{heading} {label} · {__import__("study_library").safe_markdown(turn["at"])}\n\n轮次 ID：{__import__("study_library").safe_markdown(turn.get("relatedTurnId", turn["id"]))}\n\n'
        for title, key in [('我的问题','question'),('原句翻译','translation'),('这里的含义','meaning'),('学习记录','notes')]:
            if turn.get(key): body += f'{title}：\n\n{__import__("study_library").paragraph(turn[key])}\n\n'
        usage = turn.get('usage', {})
        if usage:
            body += '\n用量：' + ('缓存命中，本轮无模型调用' if usage.get('status') == 'cached' else str(usage.get('totalTokens', '未报告')) + ' tokens') + '\n'
        body += {'unconfirmed':'尚未确认理解','understood':'本人反馈：这次解释我懂了','unclear':'本人反馈：仍然不懂'}[turn['feedback']] + '\n'
    remember = p.get('remember', False)
    state_changed = remember and r.get('learningState') != 'saved'
    if changes or added_turn or state_changed:
        if remember or r.get('learningState') != 'favorite-only':
            r['learningState'] = 'saved'
        r['updated'] = datetime.datetime.now().astimezone().isoformat()
        lib.write(r, body, version)
    return lib.result(r['id'])


def add_cards(lib, p):
    if not lib.anki_enabled:
        raise ValueError('Anki 复习已关闭；笔记保留，未添加新卡。')
    r, body, version = lib.read(p['id'])
    if p.get('targetId') and r.get('targetId', lib.target_id) != p['targetId']:
        raise ValueError('记录目标与请求目标不同；未改投。')
    cards = r.setdefault('cards', [])
    if p.get('mastery') in MASTERY_LABELS and r.get('mastery') != p['mastery']:
        r['mastery'] = p['mastery']
        body += '\n## 掌握程度\n\n' + MASTERY_LABELS[p['mastery']] + '（制卡时自评，不代表已掌握）\n'
    for proposed in p['cards']:
        cid = card_key(r['id'], proposed['front'])
        old = next((c for c in cards if c['id'] == cid), None)
        if old:
            if old['back'] != proposed['back']:
                raise ValueError('同一问题已有不同答案；请用冲突界面核对，未新增或覆盖。')
            continue
        kind = proposed.get('kind') or default_card_kind(r['entry'])
        if kind in AUDIO_KINDS:
            from study_media import require_audio
            require_audio(r, local_fields(r, body))
        target = card_target(lib, {**proposed, 'kind': kind})
        card = {'id': cid, 'front': proposed['front'], 'back': proposed['back'], 'kind': kind,
                'state': 'pending', 'noteId': None, 'deck': target['deck'], 'target': target}
        cards.append(card)
        body += '\n## 已确认复习卡\n\n' + __import__('study_library').paragraph(card['front']) + '\n\n' + __import__('study_library').paragraph(card['back']) + '\n'
    r['ankiState'] = 'pending'
    r['learningState'] = 'saved'
    baseline = r.setdefault('syncBaseline', {})
    values = {k: r['entry'].get(k, '') for k in SYNC_KEYS}
    for key, value in values.items(): baseline.setdefault(key, value)
    for card in cards:
        baseline.setdefault('card.' + card['id'] + '.front', card['front'])
        baseline.setdefault('card.' + card['id'] + '.back', card['back'])
    body = with_local_fields(body, local_fields(r, body))
    lib.write(r, body, version)
    return lib.sync(r['id'])


def _merge(key, local, remote, baseline, resolutions, conflicts):
    if remote is None: return local, local
    if local == remote: return local, local
    choice = resolutions.get(key)
    if choice == 'local': return local, local
    if choice == 'remote': return remote, remote
    if baseline is None:
        if not any(item['key'] == key for item in conflicts): conflicts.append({'key':key, 'local':local, 'remote':remote})
        return local, local
    if local == baseline: return remote, remote
    if remote == baseline: return local, local
    if not any(item['key'] == key for item in conflicts): conflicts.append({'key':key, 'local':local, 'remote':remote})
    return local, baseline


def _note_values(lib, note_id, record, fields, review_only=False, info=None):
    if info is None:
        info = lib.anki('notesInfo', {'notes':[note_id]})
    if not isinstance(info, list) or len(info) != 1 or info[0].get('noteId') != note_id:
        raise ValueError('Anki 笔记读回无效。')
    row = info[0]
    required = ('Word', 'Definition') if review_only else ('Word', 'Definition', 'Sentence', 'Source', 'URL')
    if any(not isinstance(row.get('fields', {}).get(key, {}).get('value'), str) for key in required):
        raise ValueError('关联卡的字段或模板已变化；未覆盖，请在学习设置中检查。')
    remote = {}
    for name in ('Sentence','Definition','Source','URL','Word','Audio'):
        obj = row.get('fields', {}).get(name, {})
        remote[name] = obj.get('value') if isinstance(obj, dict) else None
    return row, remote


def reconcile(lib, p):
    ident = p['id']
    path = lib.path(ident)
    r, body, version = lib.read_file(path, ident)
    if not r.get('cards') and not r.get('noteId'):
        return {**lib.result(ident), 'syncState':'local-only', 'conflicts':[]}
    if not lib.anki_enabled:
        return {**lib.result(ident), 'syncState':'paused', 'conflicts':[]}
    expected = getattr(lib, 'expected_anki_profile', '')

    def pause_if_profile_changed():
        if not expected: return None
        _, paused = sync_profile(lib.anki, expected)
        if paused:
            return {**lib.result(ident), 'syncState': 'paused', 'error': paused, 'conflicts': []}
        return None

    if pause := pause_if_profile_changed(): return pause
    if any(not c.get('noteId') for c in r.get('cards', [])):
        synced = lib.sync(ident)
        path = lib.path(ident)
        r, body, version = lib.read_file(path, ident)
        if any(not c.get('noteId') for c in r.get('cards', [])):
            return {**synced, 'syncState':'paused', 'conflicts':[]}
    fields = local_fields(r, body)
    local_cards = {c['id']: c for c in fields.get('cards', [])}
    baseline = r.setdefault('syncBaseline', {})
    resolutions = p.get('resolutions', {})
    conflicts = []
    card_updates = []
    remote_by_card = {key: [] for key in SYNC_KEYS}
    cards = r.get('cards') or [{'id':'legacy', 'front':r['entry']['word'], 'back':'', 'noteId':r['noteId']}]
    for card in cards:
        note_id = card.get('noteId')
        tag = 'study_' + ident if card['id'] == 'legacy' else 'studycard_' + card['id']
        review_only = card.get('linkedExisting') or (card['id'] == 'legacy' and r.get('linkedExisting'))
        info = None
        if review_only and note_id:
            info = lib.anki('notesInfo', {'notes': [note_id]})
            found = [note_id] if any(n.get('noteId') == note_id for n in info) else []
        else:
            found = lib.anki('findNotes', {'query':'tag:' + tag})
        if len(found) != 1 or (note_id and note_id not in found):
            r['ankiState'] = 'pending'
            r['syncState'] = 'missing' if not found else 'ambiguous'
            r['repairCardId'] = card['id']
            r['candidates'] = [{'noteId': n['noteId'], 'front': _plain(n['fields'].get('Word', {}).get('value', ''))[:30]}
                               for n in lib.anki('notesInfo', {'notes': found})] if found else []
            r['error'] = 'Anki 里的卡已被删除' if not found else f'Anki 里有 {len(found)} 张卡对应这条记录'
            if pause := pause_if_profile_changed(): return pause
            lib.write(r, body, version)
            return {**lib.result(ident), 'conflicts': []}
        note_id = found[0]
        card['reviewOnly'] = bool(review_only)
        row, raw = _note_values(lib, note_id, r, fields, review_only, info)
        actual_deck = _actual_deck(lib, row, (card.get('target') or {}).get('deck', card.get('deck', lib.deck)))
        if card['id'] != 'legacy':
            target = copy.deepcopy(card.get('target') or lib.target_details())
            target.update({'deck':actual_deck,'model':row.get('modelName',target.get('model',lib.model))})
            card['target'] = target
            card['deck'] = actual_deck
        title_meta = parse_source(raw.get('Source') or '', fields)
        explanation = parse_definition(raw.get('Definition') or '', title_meta)
        title_meta.update({k: explanation[k] for k in ('meaning','translation')})
        common = {'sentence': _plain(raw.get('Sentence') or ''), 'title':title_meta['title'], 'url':_plain(raw.get('URL') or ''),
                  'meaning':title_meta['meaning'], 'translation':title_meta['translation']}
        keep_clip = card.get('kind') in AUDIO_KINDS or bool(QUESTION_CLIP.search(raw.get('Word') or ''))
        if not (review_only or keep_clip):
            for key, value in common.items():
                remote_by_card[key].append((card, value))
        local_card = local_cards.get(card['id'], {'front':card['front'], 'back':card.get('back', '')})
        front = _plain(raw.get('Word') or '')
        back = explanation['answer']
        card_updates.append((card, note_id, raw, common, front, back, actual_deck, local_card, keep_clip))
    merged = dict(fields)
    base_after = dict(baseline)
    for key in SYNC_KEYS:
        values = remote_by_card[key]
        if not values: continue
        if len({value for _, value in values}) == 1:
            value, base = _merge(key, fields.get(key,''), values[0][1], baseline.get(key), resolutions, conflicts)
            merged[key] = value
            base_after[key] = base
        else:
            base = baseline.get(key)
            edits = {remote for card, remote in values if remote != baseline.get(key + ':' + card['id'], base)}
            if base is not None and len(edits) <= 1:
                effective = next(iter(edits)) if edits else base
                merged[key], base_after[key] = _merge(key, fields.get(key,''), effective, base, resolutions, conflicts)
            elif resolutions.get(key) == 'local':
                merged[key] = fields.get(key,'')
                base_after[key] = merged[key]
            else:
                choices = []
                for card, remote in values:
                    card_key = key + ':' + card['id']
                    choice = resolutions.get(card_key)
                    if not choice:
                        conflicts.append({'key':card_key,'local':fields.get(key,''),'remote':remote})
                    choices.append(fields.get(key,'') if choice == 'local' else remote)
                remote_choices = {remote for card, remote in values if resolutions.get(key + ':' + card['id']) == 'remote'}
                complete = all(key + ':' + c['id'] in resolutions for c,_ in values)
                if complete and len(remote_choices) <= 1:
                    merged[key] = next(iter(remote_choices)) if remote_choices else fields.get(key,'')
                    base_after[key] = merged[key]
                elif complete:
                    for card, remote in values:
                        conflicts.append({'key': key + ':' + card['id'], 'local': fields.get(key,''), 'remote': remote})
    merged_cards = {}
    for card, note_id, raw, common, front, back, actual_deck, local_card, keep_clip in card_updates:
        for key, local, remote in [('front', local_card['front'], front), ('back', local_card['back'], back)]:
            baseline_key = 'card.' + card['id'] + '.' + key
            value, base = _merge(baseline_key, local, remote, baseline.get(baseline_key), resolutions, conflicts)
            merged_cards[(card['id'], key)] = value
            base_after[baseline_key] = base
    if conflicts:
        r['syncState'] = 'conflict'
        if pause := pause_if_profile_changed(): return pause
        lib.write(r, body, version)
        return {**lib.result(ident), 'syncState':'conflict', 'conflicts':conflicts}
    # Update all linked Anki notes only after every conflict has a user choice.
    for card, note_id, raw, common, front, back, actual_deck, local_card, keep_clip in card_updates:
        # Only maintain the question-side replay on notes made with it; never retrofit old notes.
        has_replay = QUESTION_CLIP.search(raw.get('Word') or '')
        question_audio = (raw.get('Audio') or '') if has_replay else None
        answer = merged_cards[(card['id'], 'back')]
        question = merged_cards[(card['id'], 'front')]
        if keep_clip:
            # Only these individually editable fields belong to Obsidian as well.
            wanted = {}
            if question != front:
                wanted['Word'] = question_field(question, question_audio)
            elif has_replay:
                wanted['Word'] = raw['Word'][:has_replay.start()] + question_field('', question_audio)
            if answer != back:
                definition = raw['Definition']
                section = _definition_section(definition, 'answer')
                value = _field_html(answer)
                wanted['Definition'] = definition[:section.start(1)] + value + definition[section.end(1):] if section else value
        elif card.get('reviewOnly'):
            # Keep the learner's markup/media when it is their card that supplied the text.
            wanted = {}
            if question != front:
                wanted['Word'] = _field_html(question)
            if answer != back:
                wanted['Definition'] = definition_field(answer, common) if 'data-study-sync=' in raw['Definition'] else _field_html(answer)
        else:
            wanted = {'Word':_field_html(question), 'Definition':definition_field(answer, merged),
                      'Sentence':_field_html(merged['sentence']), 'URL':html.escape(merged['url']),
                      'Source':source_field(lib, r, merged, note_origin(raw.get('Source') or ''))}
        changed = {k:v for k,v in wanted.items() if raw.get(k) != v}
        if changed:
            # Anki reads can outlive our local snapshot. Do not send it after an edit.
            if lib.read_file(path, ident)[2] != version:
                raise ValueError('笔记在同步时又改过了，请刷新后再同步。')
            if pause := pause_if_profile_changed(): return pause
            lib.anki('updateNoteFields', {'note':{'id':note_id,'fields':changed}})
            row, raw_after = _note_values(lib, note_id, r, merged, card.get('reviewOnly', False))
            if any(raw_after.get(k) != v for k,v in changed.items()):
                raise ValueError('Anki 编辑后读回不同；已保留 Obsidian 记录供人工核对。')
        card['noteId'] = note_id
        if card['id'] == 'legacy':
            r['legacyCard'] = {'front':merged_cards[(card['id'], 'front')], 'back':merged_cards[(card['id'], 'back')]}
        else:
            card['front'] = merged_cards[(card['id'], 'front')]
            card['back'] = merged_cards[(card['id'], 'back')]
            card['state'] = 'synced'
            target = copy.deepcopy(card.get('target') or lib.target_details())
            target.update({'deck':actual_deck,'model':row.get('modelName',target.get('model',lib.model))})
            card['target'] = target
            card['deck'] = actual_deck
    r['favorite'] = merged.get('favorite', r.get('favorite', False))
    for key in SYNC_KEYS:
        r['entry'][key] = merged[key]
    merged['cards'] = [{**local_cards[card_id], 'front':merged_cards[(card_id, 'front')], 'back':merged_cards[(card_id, 'back')]}
                       for card_id in local_cards if (card_id, 'front') in merged_cards]
    baseline.clear(); baseline.update(base_after)
    body = with_local_fields(body, merged)
    r['syncState'] = 'synced'
    for key in ('repairCardId', 'candidates', 'error'): r.pop(key, None)
    if r.get('cards'): r['ankiState'] = 'synced' if all(c.get('state') == 'synced' for c in r['cards']) else 'pending'
    if pause := pause_if_profile_changed(): return pause
    lib.write(r, body, version)
    return {**lib.result(ident), 'syncState':'synced', 'conflicts':[]}


def repair_link(lib, p):
    r, body, version = lib.read(p['id'])
    card_id = r.get('repairCardId')
    if not card_id or p.get('repairCardId', card_id) != card_id:
        raise ValueError('要处理的卡片已变，请刷新学习库再试。')
    card = next((c for c in r.get('cards', []) if c['id'] == card_id), None)
    values = local_fields(r, body)
    expected = getattr(lib, 'expected_anki_profile', '')
    if p['choice'] in ('unlink', 'recreate'):
        detached = r.get('noteId') if card_id == 'legacy' else card.get('noteId')
        if p['choice'] == 'unlink' and detached:
            ignored_anki_notes(lib.cache_dir, expected, add=(detached,))
        if card_id == 'legacy':
            r['noteId'] = None
        else:
            r['cards'].remove(card)
        values['cards'] = [c for c in values['cards'] if c['id'] != card_id]
        for field in ('front', 'back'):
            r.get('syncBaseline', {}).pop('card.' + card_id + '.' + field, None)
        linked = bool(r.get('cards') or r.get('noteId'))
        if not linked and p['choice'] == 'unlink': r['syncBaseline'] = {}
        r.update({'ankiState': 'synced' if linked else 'saved', 'syncState': 'synced' if linked else 'local-only'})
    else:
        tag = 'study_' + r['id'] if card_id == 'legacy' else 'studycard_' + card_id
        active, paused = sync_profile(lib.anki, expected)
        if paused: raise ValueError(paused)
        if p['noteId'] not in lib.anki('findNotes', {'query': 'tag:' + tag}):
            raise ValueError('这张卡找不到了，请刷新列表后再选。')
        note = lib.anki('notesInfo', {'notes': [p['noteId']]})[0]
        if active:
            _, paused = sync_profile(lib.anki, active)
            if paused: raise ValueError(paused)
        front = _plain(note['fields']['Word']['value'])
        back = parse_definition(note['fields']['Definition']['value'], {})['answer']
        if card is None:
            r.update({'noteId': p['noteId'], 'linkedExisting': True, 'legacyCard': {'front': front, 'back': back}})
        else:
            card.update({'noteId': p['noteId'], 'linkedExisting': True, 'front': front, 'back': back, 'state': 'synced'})
        for saved in values['cards']:
            if saved['id'] == card_id: saved.update(front=front, back=back)
        r.update({'ankiState': 'synced', 'syncState': 'synced'})
        r.setdefault('syncBaseline', {}).update({'card.' + card_id + '.front': front, 'card.' + card_id + '.back': back})
    for key in ('repairCardId', 'candidates', 'error'): r.pop(key, None)
    lib.write(r, with_local_fields(body, values), version)
    return lib.result(r['id'])


def orphan_target(library, origin):
    # Compare names against configured destinations. Never open the path in the Anki link.
    folder = pathlib.PurePosixPath(origin.get('file', '')).parent
    matches = {ident: t for ident, t in library.targets.items()
               if t['vault'] and pathlib.Path(t['vault']).name == origin.get('vault')
               and pathlib.PurePosixPath(t['directory']) / '记录' == folder}
    if origin.get('target'):
        return origin['target'] if origin['target'] in matches else None
    if len({(t['vault'], t['directory']) for t in matches.values()}) == 1:
        return library.active_id if library.active_id in matches else next(iter(matches))
    return None


def orphan_record(library, note, supplied_word=''):
    from study_library import entry_id, word_group_id
    fields = {k: v.get('value', '') for k, v in note['fields'].items()}
    raw = fields.get('Source', '')
    source = parse_source(raw, {})
    meaning = parse_definition(fields.get('Definition', ''), source)
    front = _plain(fields.get('Word', ''))
    entry = {'word': '', 'sentence': _plain(fields.get('Sentence', '')) or front, 'meaning': meaning['meaning'] or meaning['answer'],
             'translation': meaning['translation'], 'title': source['title'], 'url': _plain(fields.get('URL', ''))}
    timestamp = SOURCE_TIME.search(raw)
    if timestamp:
        entry['videoTime'] = int(timestamp[1])
    origin = note_origin(raw)
    if origin.get('sense') and origin['sense'] != 'new':
        entry['sense'] = {'key': origin['sense'], 'gloss': origin.get('gloss', '')}
    if origin.get('lemma'): entry['lemma'] = origin['lemma']
    group = re.fullmatch(r'(.+)--w([a-f0-9]{32})\.md', pathlib.PurePosixPath(origin.get('file', '')).name)
    tags = note.get('tags', [])
    marked_word = origin.get('word', '')
    grouped_lemma = (group and entry.get('lemma') and word_group_id('en', entry['lemma']) == group[2]
                     and origin.get('record') == entry_id({**entry, 'word': marked_word}))
    if grouped_lemma and marked_word and word_group_id('en', marked_word) != group[2]:
        entry['groupByLemma'] = True
    if marked_word and (not group or word_group_id('en', marked_word) == group[2] or grouped_lemma):
        entry['word'] = marked_word
    else:
        # A question or an answer alone isn't a word. Only trust a match to this note's identity.
        candidates = [_plain(fields.get('Expression', '')), front, meaning['answer'], group[1] if group else '']
        for candidate in candidates:
            if not candidate or len(candidate) > 128: continue
            ident = entry_id({**entry, 'word': candidate})
            if ((group and word_group_id('en', candidate) == group[2]) or 'study_' + ident in tags
                    or 'studycard_' + card_key(ident, front) in tags):
                entry['word'] = candidate
                break
    if not entry['word'] and supplied_word:
        if group and word_group_id('en', supplied_word) != group[2]:
            raise ValueError('这个词与原笔记对不上，请核对拼写。')
        entry['word'] = supplied_word
    target = orphan_target(library, origin)
    return {'id': 'anki-' + str(note['noteId']), 'noteId': note['noteId'], 'entry': entry, **({'targetId': target} if target else {}),
            **({'sourceRecordId': origin['record']} if re.fullmatch(r'[a-f0-9]{32}', origin.get('record', '')) else {}),
            'vaultSaved': False, 'syncState': 'anki-only', 'ankiState': 'linked', 'created': ''}


def orphan_action(library, p):
    state = library.sync_state()
    expected = state.get('orphanProfile', state.get('ankiProfile', ''))
    active, paused = sync_profile(library.anki, expected)
    if paused: raise ValueError(paused)
    if active and not expected:
        raise ValueError('这份列表还没核对 Anki 账户。请等自动同步后刷新学习库。')
    if p.get('orphanAccount', '') != orphan_account_key(expected):
        raise ValueError('这张卡来自旧列表。请刷新学习库后再选择。')
    if p['choice'] == 'restore' and p['noteId'] in linked_note_ids(r for _, _, r in library.indexed()[1].values()):
        return {'done': True}
    row = next((r for r in state.get('orphans', []) if r['noteId'] == p['noteId']), None)
    if row is None: raise ValueError('这张卡已处理，请刷新列表。')
    if p['choice'] == 'restore':
        from study_library import entry_id, normalize_entry
        info = library.anki('notesInfo', {'notes': [p['noteId']]})
        if active:
            _, paused = sync_profile(library.anki, active)
            if paused: raise ValueError(paused)
        if not info: raise ValueError('Anki 里的卡已被删除，请刷新列表。')
        if 'japanese_study' in info[0].get('tags', []): raise ValueError('这是日语卡，不能重建到英语笔记里。')
        fresh = orphan_record(library, info[0], p.get('word', ''))
        entry = fresh['entry']
        if not entry['word']: raise ValueError('卡片里找不到原词。请在学习库填入原词，再重建笔记。')
        entry = normalize_entry(entry)
        target = fresh.get('targetId')
        if not target and p.get('targetId') != library.active_id:
            raise ValueError('找不到原保存位置。请刷新学习库，看清文件夹后再点重建。')
        if target and p.get('targetId', target) != target:
            raise ValueError('保存位置已变，请刷新学习库后再点重建。')
        target = target or library.active_id
        ident = entry_id(entry)
        front = _plain(info[0]['fields']['Word']['value'])
        tags = info[0].get('tags', [])
        card_id = card_key(ident, front)
        lib = library.locate(ident)
        if lib is None:
            lib = library.library_for(target)
            lib.handle({'action': 'librarySave', 'entry': entry, 'makeCard': False, 'turns': []})
        elif (str(lib.vault), str(lib.relative)) != (library.targets[target]['vault'], library.targets[target]['directory']):
            raise ValueError('这条笔记已经在另一个文件夹里，请先核对；没有覆盖。')
        elif fresh.get('sourceRecordId') != ident and 'study_' + ident not in tags and 'studycard_' + card_id not in tags:
            raise ValueError('已经有同词同句的笔记，但这张旧卡不能确认是同一个意思。没有合并，请点「Anki 查看」对照原卡。')
        r, body, version = lib.read(ident)
        back = parse_definition(info[0]['fields']['Definition']['value'], {})['answer']
        kind = next((tag.removeprefix('study_kind::') for tag in tags
                     if tag.startswith('study_kind::') and tag.removeprefix('study_kind::') in CARD_STAGES), 'context')
        if not any(c.get('noteId') == p['noteId'] for c in r.get('cards', [])):
            if 'studycard_' + card_id not in tags or any(c['id'] == card_id for c in r.get('cards', [])):
                card_id = hashlib.sha256(('restored:' + str(p['noteId'])).encode()).hexdigest()[:32]
            r.setdefault('cards', []).append({'id': card_id, 'front': front, 'back': back, 'noteId': p['noteId'], 'linkedExisting': True, 'state': 'synced', 'kind': kind})
        r.update({'ankiState': 'synced', 'syncState': 'synced'})
        values = local_fields(r, body)
        values['cards'] = [{'id': c['id'], 'front': c['front'], 'back': c['back']} for c in r['cards']]
        lib.write(r, with_local_fields(body, values), version)
    if p['choice'] == 'ignore':
        ignored_anki_notes(library.cache_dir, active, add=[p['noteId']])
    return {'done': True}


def handle(lib, p):
    action = p['action']
    if action == 'libraryRepair': return repair_link(lib, p)
    if action == 'libraryFavorite': return favorite(lib, p)
    if action == 'libraryUpdate': return update(lib, p)
    if action == 'libraryCardsAdd': return add_cards(lib, p)
    if action == 'libraryReconcile':
        try:
            return reconcile(lib, p)
        except (OSError, TimeoutError):
            return {**lib.result(p['id']), 'syncState':'pending', 'conflicts':[], 'error':'Anki 未连接；更新仍待同步。'}
    raise ValueError('不支持的同步操作。')


def comparable_field(key, value):
    if key == 'Word' and value:
        return QUESTION_CLIP.sub('', value)
    return parse_definition(value, {})['answer'] if key == 'Definition' else value


def require_deck(lib, deck):
    decks = lib.anki('deckNames', {})
    if not isinstance(decks, list) or deck not in decks:
        raise ValueError('目标牌组不存在；请在学习与保存设置中明确创建，不自动补建。')


def card_tags(record, kind):
    entry = record['entry']
    source = 'subtitles' if entry.get('subtitleSource') else 'video' if entry.get('videoTime') is not None else 'web' if entry.get('url') else 'dictionary'
    tags = ['study_kind::' + kind, 'study_source::' + source] + ['study_media::' + key for key in ('audio','image') if record.get('media', {}).get(key)]
    if kind in CARD_STAGES:
        tags.append('study_stage::' + str(CARD_STAGES[kind]))
    if record.get('mastery') in MASTERY_LABELS:
        tags.append('study_mastery::' + record['mastery'])
    return tags


def schedule_new_card(lib, record, card, note_info):
    """A learner who already recognises the word sees stage-1 cards a few days later.

    Only cards created in this request are touched; existing schedules never change.
    """
    if record.get('mastery') != 'known' or CARD_STAGES.get(card.get('kind')) != 1:
        return None
    cards = note_info.get('cards', []) if isinstance(note_info, dict) else []
    if not isinstance(cards, list) or not cards:
        return None
    try:
        lib.anki('setDueDate', {'cards': cards, 'days': '3-7'})
        return '已按“认识但不会用”延后 3–7 天'
    except Exception:
        return '卡片已建好；延后排程未成功，可在 Anki 里手动调整'
