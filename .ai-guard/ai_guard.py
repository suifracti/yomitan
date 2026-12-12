"""ai-guard: the Vault rules that code can enforce, shared by every project (Vault AGENTS §6, 2026-12-11).

One file, no dependencies. Each project keeps its specifics in `.ai-guard.json` at the repo root and a vendored
copy of this file in `.ai-guard/ai_guard.py` (so git hooks work on any machine); the Vault copy is the source.

Every AI client is covered, not only Claude Code: git hooks fire for any committer, ship scripts call `ship`
themselves, and the session/heavy hooks are registered for Claude Code, Codex and Grok by `machine --write`.

    python ai_guard.py session                 # SessionStart hook (or run by hand): project state + hard rules
    python ai_guard.py doctor [--fix]          # start-of-work self-check on any computer; --fix re-syncs from the Vault
    python ai_guard.py heavy                   # PreToolUse hook (stdin JSON, Claude/Codex/Grok): exit 2 = refuse
    python ai_guard.py ship                    # called by install/pack scripts: exit 1 at the verification cap
    python ai_guard.py precommit               # git pre-commit: refuse listed files, run the project's tests
    python ai_guard.py commitmsg MSGFILE       # git commit-msg: staged files must sit inside the cited issues' touches
    python ai_guard.py live status|check|bump --what X|ok --note X|waive --reason X   # real-verification cap
    python ai_guard.py ledger check|write|summary|changed|find WORD...               # issue ledger; find = regression lookup
    python ai_guard.py install [--repo DIR]    # vendor this file into DIR/.ai-guard/ and install the git hooks
    python ai_guard.py machine [--write]       # this computer: AI entry files + Claude/Codex/Grok hooks
    python ai_guard.py entries [--write]       # only the AI entry files (~/.claude/CLAUDE.md, ~/.codex/AGENTS.md, …)
"""
from __future__ import annotations

import argparse
import datetime as dt
import fnmatch
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

VERSION = "2026-12-12.6"
HERE = Path(__file__).resolve()
CONFIG = ".ai-guard.json"
DEFAULT_HEAVY_EXE = ["blender.exe", "UnrealEditor.exe", "UnrealEditor-Cmd.exe", "retoc.exe"]
DEFAULT_HEAVY_CMD = r"blender|UnrealEditor|retoc"
DEFAULT_TMP = {"nt": "D:/Temp/ai-tmp"}   # heavy temp never on the system drive (Vault AGENTS §3.2)
PROBE = re.compile(r"^\s*(tasklist|Get-Process|ps\b|pgrep|grep|rg\b|ls\b|cat\b|head\b|tail\b|git\b|Select-String|"
                   r"Get-Content|type\b|dir\b|echo\b|wc\b|find\b|sed -n)", re.I)
UNIVERSAL = """通用硬规则（Vault AGENTS；能自动执行的已由 ai-guard 执行）：
- 中文回复，先结论；开工先读 Vault AGENTS 与项目入口、记忆、交接，不凭印象；规则只在 Vault 与项目 AGENTS，不在客户端私有记忆。
- 用户新反馈先进问题台账并绑检查再动手；同类第二次出现先修检查；检查要能认出当初的坏样本；数值只许变好；残余不自行接受。
- 旧问题又出现先 `ai_guard.py ledger find 关键词` 查根因、修法、上次好的版本；交给用户看的先按缺陷清单自查；离线检查不代替实测。
- 修复前写清会改哪些文件/部位（台账 touches 或 SCOPE），提交说明引台账号；范围外改动写 `scope+: 原因`。
- 离线改动连续 3 批未经真机/用户验证：停下新修复，先给验收清单；用户免测就记未测（live waive）。
- 重临时文件不写系统盘；Blender/UE/打包等重型进程串行；提交前钩子必须通过，禁止 --no-verify。"""


# ---------------------------------------------------------------- helpers
def git(*args, cwd=None) -> str:
    try:
        return subprocess.run(["git", "-c", "core.quotepath=off", *args], cwd=cwd, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=20).stdout.strip()
    except Exception:
        return ""


def repo_root(start: Path | None = None) -> Path | None:
    out = git("rev-parse", "--show-toplevel", cwd=str(start or Path.cwd()))
    return Path(out) if out else None


def load_config(root: Path | None) -> dict | None:
    if root and (root / CONFIG).is_file():
        return json.loads((root / CONFIG).read_text(encoding="utf-8"))
    return None


def utf8_stdout():
    for s in (sys.stdout, sys.stderr):        # hook hosts read both streams as UTF-8
        try:
            s.reconfigure(encoding="utf-8")
        except Exception:
            pass


def vault_root() -> Path | None:
    """the Vault this file lives in (…/99-系统与后台/工具/ai-guard/ai_guard.py), else None for a vendored copy."""
    p = HERE.parents[3] if len(HERE.parents) > 3 else None
    return p if p and (p / "AGENTS.md").is_file() else None


def find_vault(cfg: dict | None) -> Path | None:
    """this file's Vault, else env AI_GUARD_VAULT or the project's `vault` candidates (one per machine)."""
    v = vault_root()
    if v:
        return v
    for c in [os.environ.get("AI_GUARD_VAULT", "")] + list((cfg or {}).get("vault", [])):
        p = Path(os.path.expanduser(c)) if c else None
        if p and (p / "AGENTS.md").is_file():
            return p
    return None


def budget_overruns(root: Path | None, cfg: dict | None, only: set[str] | None = None) -> list[str]:
    """hot pages over their size budget (Vault AGENTS §2.2, bytes): repo `budgets` and Vault-relative `vault_budgets`."""
    out = []
    for base, key in ((root, "budgets"), (find_vault(cfg), "vault_budgets")):
        for pat, kb in ((cfg or {}).get(key) or {}).items():            # values in KB; patterns may use * globs
            if base is None or (only is not None and key != "budgets"):
                continue
            files = sorted(base.glob(pat)) if any(c in pat for c in "*?[") else [base / pat]
            for f in files:
                rel = f.relative_to(base).as_posix()
                if (only is None or rel in only) and f.is_file() and f.stat().st_size > kb * 1024:
                    out.append(f"{'Vault ' if key == 'vault_budgets' else ''}{rel} {f.stat().st_size / 1024:.1f} KB > {kb} KB")
    return out


def glob_hit(path: str, patterns) -> bool:
    for g in patterns or []:
        g = g.rstrip("/")
        if fnmatch.fnmatchcase(path, g) or path == g or path.startswith(g + "/"):
            return True
    return False


def section(text: str, title: str, limit: int = 14) -> list[str]:
    m = re.search(rf"^##+ {re.escape(title)}.*?$(.*?)(?=^## |\Z)", text, re.M | re.S)
    if not m:
        return []
    lines = [ln for ln in m.group(1).strip().splitlines() if ln.strip()]
    return lines[:limit] + (["  …（见原文）"] if len(lines) > limit else [])


def run_cmd(cmd: list[str], root: Path, timeout=900, paths=()) -> tuple[int, str]:
    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    if paths:
        env["PYTHONPATH"] = os.pathsep.join([str(root / x) for x in paths] + [env.get("PYTHONPATH", "")])
    try:
        r = subprocess.run(cmd, cwd=root, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=timeout, env=env)
        return r.returncode, (r.stdout + r.stderr).strip()
    except Exception as exc:
        return 1, repr(exc)


# ---------------------------------------------------------------- live gate (real-verification cap)
def live_path(root: Path, cfg: dict) -> Path:
    return root / cfg.get("live", {}).get("file", ".ai-guard/live_gate.json")


def live_load(root: Path, cfg: dict) -> dict:
    p = live_path(root, cfg)
    d = json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {}
    d.setdefault("limit", cfg.get("live", {}).get("limit", 3))
    d.setdefault("batches", []); d.setdefault("history", [])
    d["batches"] = [b for b in d["batches"] if not b.get("git")] + git_batches(root, cfg, d)
    return d


def skip_subject(cfg: dict, subject: str) -> bool:
    """commits written by a tool, not an AI (e.g. an app's own sync), named by `audit.skip_subject` regexes."""
    return any(re.search(rx, subject) for rx in (cfg.get("audit") or {}).get("skip_subject", []))


def git_batches(root: Path, cfg: dict, d: dict) -> list[dict]:
    """`live.batch_paths`: every commit touching these paths since the last `live ok`/`waive` counts as one unverified
    batch (e.g. a batch of AI translations), counted from git so every computer sees the same number."""
    paths = (cfg.get("live") or {}).get("batch_paths")
    if not paths or not git("rev-parse", "HEAD", cwd=root):
        return []
    since = d.get("ok_head") or (git("log", "--diff-filter=A", "--format=%H", "--", CONFIG, cwd=root).splitlines() or [""])[-1]
    rng = [f"{since}..HEAD"] if since and git("cat-file", "-t", since, cwd=root) else ["HEAD"]
    out = []
    for ln in git("log", "--no-merges", "--format=%h%x09%ad%x09%s", "--date=short", *rng, "--", *paths, cwd=root).splitlines():
        h, date, subj = (ln.split("\t") + ["", ""])[:3]
        if h and not skip_subject(cfg, subj):
            out.append({"date": date, "what": f"{h} {subj}", "git": True})
    return out


def live_save(root: Path, cfg: dict, d: dict):
    p = live_path(root, cfg)
    p.parent.mkdir(parents=True, exist_ok=True)
    keep = {**d, "batches": [b for b in d["batches"] if not b.get("git")]}
    p.write_text(json.dumps(keep, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def live_line(d: dict, what: str) -> str:
    n, lim = len(d["batches"]), d["limit"]
    last = d.get("last_real") or {}
    tail = f"上次真实验证 {last.get('date', '无记录')}" + (f"（{last.get('note')}）" if last.get("note") else "")
    if n >= lim:
        return f"⚠ 已连续 {n} 批离线改动未经{what}（上限 {lim}）：停下新修复，先出验收清单；用户免测用 live waive 记原话。{tail}"
    return f"未经{what}的离线改动 {n}/{lim} 批；{tail}"


def cmd_live(args, root: Path, cfg: dict) -> int:
    d = live_load(root, cfg)
    what = cfg.get("live", {}).get("what", "真实验证")
    today = dt.date.today().isoformat()
    if args.action == "status":
        print(live_line(d, what)); [print("  -", b["date"], b["what"]) for b in d["batches"]]
        return 0
    if args.action == "check":
        print(live_line(d, what))
        return 1 if len(d["batches"]) >= d["limit"] else 0
    if args.action == "bump":
        d["batches"].append({"date": today, "what": args.what or "未注明"})
    elif args.action in ("ok", "waive"):
        note = args.note if args.action == "ok" else args.reason
        if not note:
            print("需要 --note（验证结果）或 --reason（用户原话与日期）"); return 2
        d["history"].append({"date": today, "kind": "真实验证通过" if args.action == "ok" else "用户免测",
                             "note": note, "cleared": d["batches"]})
        d["batches"] = []
        d["ok_head"] = git("rev-parse", "HEAD", cwd=root)
        if args.action == "ok":
            d["last_real"] = {"date": today, "note": note}
    live_save(root, cfg, d)
    print(live_line(d, what))
    return 0


# ---------------------------------------------------------------- generic issue ledger
STATUSES = {"open": "未修或有残余", "fixed_untested": "已改未实测", "live_ok": "实测通过",
            "recurred": "复发", "deferred_user": "用户同意暂缓"}


def ledger_paths(root: Path, cfg: dict) -> tuple[Path, Path] | None:
    lc = cfg.get("ledger") or {}
    if not lc.get("file"):
        return None
    return root / lc["file"], root / lc.get("view", re.sub(r"\.json$", ".md", lc["file"]))


def ledger_load(root: Path, cfg: dict) -> dict | None:
    lp = ledger_paths(root, cfg)
    if lp and lp[0].is_file():
        return json.loads(lp[0].read_text(encoding="utf-8"))
    return None


def ledger_errors(doc: dict) -> list[str]:
    errs, seen = [], set()
    statuses = doc.get("statuses", STATUSES); gates = doc.get("gates", {})
    for i in doc.get("issues", []):
        iid = i.get("id", "?")
        if iid in seen: errs.append(f"{iid} 重复")
        seen.add(iid)
        if i.get("status") not in statuses: errs.append(f"{iid} 状态 {i.get('status')} 未定义")
        if not i.get("gates"): errs.append(f"{iid} 没有绑定检查（至少一项；实在不能自动查就绑 live）")
        for g in i.get("gates", []):
            if g not in gates: errs.append(f"{iid} 的检查 {g} 不在 gates 登记表")
    return errs


def ledger_summary(doc: dict) -> list[str]:
    st = doc.get("statuses", STATUSES)
    cnt = {}
    for i in doc.get("issues", []):
        cnt[i["status"]] = cnt.get(i["status"], 0) + 1
    out = ["台账 " + " / ".join(f"{st.get(k, k)} {v}" for k, v in cnt.items())]
    out += [f"{st.get(i['status'], i['status'])} {i['id']} {i['title']}" for i in doc.get("issues", [])
            if i["status"] in ("open", "recurred")]
    return out


def ledger_view(doc: dict) -> str:
    st = doc.get("statuses", STATUSES)
    rows = ["| ID | 问题 | 状态 | 绑定检查 | 最近实测 | 会改到 |", "|---|---|---|---|---|---|"]
    for i in doc.get("issues", []):
        rows.append(f"| {i['id']} | {i['title']} | {st.get(i['status'], i['status'])} | {', '.join(i.get('gates', []))} | "
                    f"{i.get('last_live', '')} | {', '.join(i.get('touches', []))} |")
    gates = ["| 检查 | 类型 | 工具 | 查什么 |", "|---|---|---|---|"]
    gates += [f"| {k} | {v.get('kind', '')} | {v.get('tool', '')} | {v.get('what', '')} |" for k, v in doc.get("gates", {}).items()]
    return ("# 问题台账\n\n> 由 `ai_guard.py ledger write` 从同名 JSON 生成，勿手改。状态唯一来源是 JSON。\n\n"
            + "\n".join(ledger_summary(doc)[:1]) + "\n\n" + "\n".join(rows) + "\n\n## 检查登记\n\n" + "\n".join(gates) + "\n")


def ledger_find(doc: dict, words: list[str], root: Path, cfg: dict) -> list[str]:
    """regression lookup: rows whose text holds every word, with the fix recipe, last good version and proof."""
    st = doc.get("statuses", STATUSES)
    dirs = (cfg.get("ledger") or {}).get("refs_dirs", [])
    out = []
    for i in doc.get("issues", []):
        blob = json.dumps(i, ensure_ascii=False).lower()
        if not all(w.lower() in blob for w in words):
            continue
        out.append(f"{i['id']} {i['title']}（{st.get(i['status'], i['status'])}，最近实测：{i.get('last_live', '无')}）")
        for k, label in (("cause", "根因"), ("fix", "修法"), ("good", "上次好的版本"), ("proof", "反例"), ("note", "经过")):
            if i.get(k):
                v = i[k] if isinstance(i[k], str) else json.dumps(i[k], ensure_ascii=False)
                out.append(f"  {label}：{v if len(v) <= 600 else v[:600] + '…（见台账原文）'}")
        refs = []
        for r in i.get("refs", []):
            hit = next((f"{d}/{r}.md" for d in dirs if (root / d / f"{r}.md").is_file()), None)
            refs.append(hit or r)
        if refs:
            out.append("  记忆/依据：" + "；".join(refs))
        out.append("  检查：" + ", ".join(i.get("gates", [])) + "；会改到：" + ", ".join(i.get("touches", [])))
    return out or [f"台账里没有同时含 {' '.join(words)} 的行：按 §2.2 新增一行再动手。"]


def cmd_ledger(args, root: Path, cfg: dict) -> int:
    if args.action == "find":
        lf = (cfg.get("ledger") or {}).get("file") or (cfg.get("scope") or {}).get("ledger")
        if not lf or not (root / lf).is_file():
            print("本项目没有台账（.ai-guard.json 的 ledger.file 或 scope.ledger）"); return 2
        print("\n".join(ledger_find(json.loads((root / lf).read_text(encoding="utf-8")), args.words, root, cfg)))
        return 0
    lp = ledger_paths(root, cfg)
    if not lp:
        print("本项目 .ai-guard.json 未配置 ledger.file"); return 2
    doc = ledger_load(root, cfg)
    if doc is None:
        print(f"台账不存在：{lp[0]}"); return 2
    errs = ledger_errors(doc)
    if args.action == "write":
        lp[1].write_text(ledger_view(doc), encoding="utf-8")
    if args.action == "changed":
        files = [f for f in git("diff", "--name-only", "HEAD", cwd=root).splitlines() if f]
        for i in doc.get("issues", []):
            hit = [f for f in files if glob_hit(f, i.get("touches", []))]
            if hit:
                print(f"{i['id']} {i['title']}：{', '.join(hit)} → 必跑 {', '.join(i.get('gates', []))}")
    if args.action == "summary":
        print("\n".join(ledger_summary(doc)))
    stale = lp[1].is_file() and lp[1].read_text(encoding="utf-8") != ledger_view(doc)
    for e in errs:
        print("LEDGER_ERROR", e)
    if args.action == "check" and stale:
        print("台账视图过期：运行 ai_guard.py ledger write")
    return 1 if errs or (args.action == "check" and stale) else 0


# ---------------------------------------------------------------- session (Claude SessionStart)
def set_tmp(cfg: dict | None, root: Path | None) -> str | None:
    """point TMP/TEMP/TMPDIR of later Bash commands at a non-system drive via CLAUDE_ENV_FILE (settings `env` is not
    applied to tool shells in every host, and Git Bash re-derives TMP from Windows)."""
    tmp = (cfg or {}).get("tmp") or DEFAULT_TMP.get(os.name)
    envf = os.environ.get("CLAUDE_ENV_FILE")
    if not tmp or not envf:
        return None
    t = Path(tmp) if Path(tmp).is_absolute() else (root / tmp)
    t.mkdir(parents=True, exist_ok=True)
    with open(envf, "a", encoding="utf-8") as f:
        for k in ("TMP", "TEMP", "TMPDIR"):
            f.write(f"export {k}='{t}'\n")
    return str(t)


def selfcheck(root: Path, cfg: dict) -> list[str]:
    """what every AI on every computer re-checks at start (Vault AGENTS §6): hooks in this checkout (installed if
    missing), commits that skipped the hooks, ledger validity, page budgets."""
    out = []
    fixed = ensure_git_hooks(root)
    if fixed:
        out.append(f"已为本检出补装 git 钩子：{', '.join(fixed)}（新电脑/新克隆自动补）")
    if block_drift(root, cfg):
        out.append("⚠ 本仓库 AGENTS.md 的「开工第一步」与 Vault 模板不同：运行 Vault 里的 ai_guard.py install --repo . 再提交")
    bad = audit_commits(root, cfg)
    if bad:
        out.append(f"⚠ 有 {len(bad)} 个提交没过提交检查就进了仓库（没装钩子的电脑或 --no-verify）：先补台账 touches 或在下一个提交里写 `scope+:` 说明，再继续：")
        out += ["  - " + b for b in bad[:8]] + (["  - …"] if len(bad) > 8 else [])
    lf = (cfg.get("ledger") or {}).get("file") or (cfg.get("scope") or {}).get("ledger")
    if lf and (root / lf).is_file():
        try:
            errs = ledger_errors(json.loads((root / lf).read_text(encoding="utf-8")))
        except Exception as exc:
            errs = [f"台账读不出：{exc!r}"]
        if errs:
            out.append("⚠ 台账不合规：" + "；".join(errs[:5]))
    over = budget_overruns(root, cfg)
    if over:
        out.append("⚠ 热页超篇幅（Vault AGENTS §2.2，下次改它时先归档旧段落）：" + "；".join(over))
    return out


def cmd_doctor(args, root: Path | None, cfg: dict | None) -> int:
    """the start-of-work self-check by hand (any client, any computer); --fix also re-syncs this computer's AI entry
    files and client hooks and the repo's vendored copy from the Vault."""
    v = find_vault(cfg)
    vg = v / "99-系统与后台/工具/ai-guard/ai_guard.py" if v else None
    out = []
    if args.fix and vg and vg.is_file():
        r = subprocess.run([sys.executable, str(vg), "machine", "--write"], capture_output=True, text=True,
                           encoding="utf-8", errors="replace")
        out.append("本机 AI 入口与钩子：" + (r.stdout.strip().splitlines() or ["已是最新"])[0])
        if root and cfg:
            r = subprocess.run([sys.executable, str(vg), "install", "--repo", str(root)], capture_output=True, text=True,
                               encoding="utf-8", errors="replace")
            out.append(r.stdout.strip())
    elif not vg:
        out.append("⚠ 找不到 Vault（总规则与通用工具）：在 .ai-guard.json 的 vault 加本机路径，或设环境变量 AI_GUARD_VAULT")
    if root and cfg:
        out += selfcheck(root, cfg)
        if cfg.get("live"):
            out.append(live_line(live_load(root, cfg), cfg["live"].get("what", "真实验证")))
    elif root:
        out.append(f"{root} 没有 {CONFIG}：这个仓库还没接入 ai-guard（见 Vault 工具 README 的每个项目装一次）")
    print("\n".join(x for x in out if x) or "体检通过")
    return 0


def cmd_session(args, root: Path | None, cfg: dict | None) -> int:
    out = []
    t = set_tmp(cfg, root)
    v = vault_root() or find_vault(cfg)
    if not cfg:
        where = str(root) if root else str(Path.cwd())
        out.append(f"# ai-guard：{where} 未接入（无 .ai-guard.json）")
        out.append(f"先读 Vault 总规则 {v / 'AGENTS.md' if v else 'AGENTS.md'} 与对应项目入口（03-项目与工程/项目）。")
        if t:
            out.append(f"临时目录：{t}")
        out.append(UNIVERSAL)
        print("\n".join(out)); return 0
    sc = cfg.get("session", {})
    out.append(f"# {cfg.get('project', root.name)} 现场（ai-guard SessionStart 自动注入）")
    head = git("log", "-1", "--format=%h %s", cwd=root)
    ahead = git("rev-list", "--count", "@{u}..HEAD", cwd=root)
    skip = cfg.get("precommit", {}).get("do_not_commit", [])
    dirty = len([x for x in git("status", "--porcelain", cwd=root).splitlines()
                 if x and not x.startswith("??") and not glob_hit(x[3:].strip('"'), skip)])
    out.append(f"分支 {git('branch', '--show-current', cwd=root)} · HEAD {head}"
               + (f" · 未推送 {ahead}" if ahead not in ("", "0") else "") + (f" · 已改未提交 {dirty}" if dirty else ""))
    if cfg.get("vault_entry"):
        out.append(f"Vault 入口：{cfg['vault_entry']}；总规则：{v / 'AGENTS.md' if v else 'Vault AGENTS.md'}")
    if sc.get("summary_cmd"):
        rc, txt = run_cmd(sc["summary_cmd"], root, timeout=60)
        out += [ln for ln in txt.splitlines() if ln.strip()][-14:]
    elif ledger_load(root, cfg) is not None:
        out += ledger_summary(ledger_load(root, cfg))[:14]
    if cfg.get("live"):
        out.append(live_line(live_load(root, cfg), cfg["live"].get("what", "真实验证")))
    if sc.get("status_file") and (root / sc["status_file"]).is_file():
        text = (root / sc["status_file"]).read_text(encoding="utf-8")
        for title in sc.get("sections", []):
            s = section(text, title)
            if s:
                out.append(f"{sc['status_file']} · {title}："); out += s
    vend = root / ".ai-guard" / "ai_guard.py"
    if vault_root() and vend.is_file():
        m = re.search(r'VERSION = "([^"]+)"', vend.read_text(encoding="utf-8"))
        if m and m.group(1) != VERSION:
            out.append(f"⚠ 本仓库 .ai-guard 版本 {m.group(1)} ≠ Vault {VERSION}：运行 ai_guard.py install --repo {root}")
    unmanaged = entry_drift() if vault_root() else [
        home() / d / f for d, f in ENTRY_TARGETS if (home() / d).is_dir() and "ai-guard/entry.md" not in
        ((home() / d / f).read_text(encoding="utf-8", errors="replace") if (home() / d / f).is_file() else "")]
    if unmanaged:
        tool = (v / "99-系统与后台/工具/ai-guard/ai_guard.py").as_posix() if v else "<Vault>/99-系统与后台/工具/ai-guard/ai_guard.py"
        out.append(f"⚠ 本机 AI 入口文件不是统一模板（新电脑或被改过，各家 AI 会读到不同规则）：运行 python \"{tool}\" machine --write")
    out += selfcheck(root, cfg)
    out.append(f"临时目录：{t}" if t else "临时目录：本宿主未提供 CLAUDE_ENV_FILE，重临时输出自己指定 D 盘目录")
    out.append(UNIVERSAL)
    if sc.get("rules"):
        out.append("项目硬规则："); out += [f"- {r}" for r in sc["rules"]]
    print("\n".join(out))
    return 0


# ---------------------------------------------------------------- heavy-process lock (Claude PreToolUse)
def running_exes() -> set[str]:
    try:
        if os.name == "nt":
            r = subprocess.run(["tasklist", "/FO", "CSV", "/NH"], capture_output=True, text=True, errors="replace", timeout=10)
            return {ln.split('","')[0].strip('"').lower() for ln in r.stdout.splitlines() if ln.startswith('"')}
        r = subprocess.run(["ps", "-A", "-o", "comm="], capture_output=True, text=True, errors="replace", timeout=10)
        return {Path(x.strip()).name.lower() for x in r.stdout.splitlines() if x.strip()}
    except Exception:
        return set()


def segments(command: str) -> list[str]:
    """split a shell line on && || ; | and newlines, but not inside quotes (`grep "a|install_pack"` is one probe)."""
    out, cur, q, i, s = [], [], None, 0, command or ""
    while i < len(s):
        c = s[i]
        if q:
            if c == "\\" and q == '"' and i + 1 < len(s):
                cur.append(s[i:i + 2]); i += 2; continue
            if c == q:
                q = None
            cur.append(c)
        elif c in "'\"":
            q = c; cur.append(c)
        elif c in ";|\n&":
            if c == "&" and s[i:i + 2] != "&&":
                cur.append(c); i += 1; continue
            out.append("".join(cur)); cur = []
            i += 2 if s[i:i + 2] in ("&&", "||") else 1
            continue
        else:
            cur.append(c)
        i += 1
    out.append("".join(cur))
    return [x for x in out if x.strip()]


def runs(command: str, pattern: str) -> bool:
    """does some executed segment match, ignoring read-only probes such as grep / echo / git?"""
    rx = re.compile(pattern, re.I)
    return any(rx.search(seg) and not PROBE.match(seg) for seg in segments(command))


def tool_command(data: dict) -> str:
    """the shell command in a PreToolUse payload from Claude Code (Bash/PowerShell), Codex (shell, list argv) or Grok."""
    ti = data.get("tool_input", data.get("input", data.get("arguments")))
    if isinstance(ti, str):
        try:
            ti = json.loads(ti)
        except Exception:
            return ti
    if isinstance(ti, dict):
        c = ti.get("command", ti.get("cmd", ti.get("script", "")))
    else:
        c = ti or data.get("command", "")
    if isinstance(c, list):
        c = " ".join(map(str, c))
    return c if isinstance(c, str) else ""


def heavy_decide(command: str, procs: set[str], cfg: dict | None) -> str | None:
    hc = (cfg or {}).get("heavy", {})
    exes = [e.lower() for e in hc.get("exe", DEFAULT_HEAVY_EXE)]
    if not runs(command, hc.get("cmd", DEFAULT_HEAVY_CMD)):
        return None
    busy = [e for e in exes if e in procs]
    if busy:
        return f"重型进程串行：{'、'.join(busy)} 正在运行，等它结束再启动新的（Vault AGENTS §3.2；ai-guard heavy）。"
    for rule in hc.get("block_while", []):
        if rule["exe"].lower() in procs and runs(command, rule["cmd"]):
            return rule["why"]
    return None


def live_block(command: str, root: Path | None, cfg: dict | None) -> str | None:
    """a command that ships a new batch (config live.block_cmd) is refused while the real-verification cap is hit."""
    lc = (cfg or {}).get("live") or {}
    if not root or not lc.get("block_cmd") or not runs(command, lc["block_cmd"]):
        return None
    d = live_load(root, cfg)
    if len(d["batches"]) >= d["limit"]:
        return ("真实验证上限：" + live_line(d, lc.get("what", "真实验证")) +
                " 先请用户验证（live ok --note），或记下用户免测原话（live waive --reason）。")
    return None


def cmd_heavy(args, root, cfg) -> int:
    try:
        data = json.load(sys.stdin)
        command = tool_command(data)
        if not command:
            return 0
        cwd = data.get("cwd")
        if cwd and not cfg:
            r2 = repo_root(Path(cwd)); cfg = load_config(r2)
        r_ = repo_root(Path(cwd)) if cwd else repo_root()
        reason = live_block(command, r_, cfg)
        hc = (cfg or {}).get("heavy", {})
        rx = re.compile(hc.get("cmd", DEFAULT_HEAVY_CMD), re.I)
        if not reason and not rx.search(command):
            return 0
        reason = reason or heavy_decide(command, running_exes(), cfg)
    except Exception:
        return 0
    if reason:
        print(reason, file=sys.stderr)           # exit 2 + stderr refuses the call in Claude Code, Codex and Grok alike
        return 2
    return 0


def cmd_ship(args, root: Path, cfg: dict) -> int:
    """install/pack scripts call this before they ship a batch, so no client can bypass the cap by skipping hooks."""
    reasons = []
    lc = cfg.get("live") or {}
    if lc:
        d = live_load(root, cfg)
        if len(d["batches"]) >= d["limit"]:
            reasons.append("真实验证上限：" + live_line(d, lc.get("what", "真实验证")) +
                           " 先请用户验证（live ok --note），或记下用户免测原话（live waive --reason）。")
    procs = running_exes()
    reasons += [r["why"] for r in cfg.get("heavy", {}).get("block_while", []) if r["exe"].lower() in procs]
    for r in reasons:
        print("ai-guard ship：" + r)
    return 1 if reasons else 0


# ---------------------------------------------------------------- git hooks
def staged(root: Path) -> list[str]:
    return [p for p in git("diff", "--cached", "--name-only", "--diff-filter=ACMR", cwd=root).splitlines() if p]


def tests_for(files: list[str], tm: dict, root: Path) -> list[str]:
    """test modules for the staged sources: tests/test_<stem>*.py, plus staged test files themselves."""
    mods = set()
    for f in files:
        p = Path(f)
        if p.suffix != ".py":
            continue
        if fnmatch.fnmatchcase(p.name, "test_*.py") and glob_hit(f, tm.get("test_dirs", ["tests"])):
            mods.add(p.stem); continue
        if glob_hit(f, tm.get("src_dirs", [])):
            for d in tm.get("test_dirs", ["tests"]):
                mods.update(x.stem for x in (root / d).glob(f"test_{p.stem}*.py"))
    return sorted(mods)


def cmd_precommit(args, root: Path, cfg: dict) -> int:
    pc = cfg.get("precommit", {})
    files = staged(root)
    bad = [f for f in files if glob_hit(f, pc.get("do_not_commit", []))]
    if bad and os.environ.get("AI_GUARD_ALLOW_LISTED") != "1":
        print("pre-commit：这些文件在 .ai-guard.json 的 do_not_commit 里（无关既有改动），先 git restore --staged：")
        for f in bad:
            print("   ", f)
        return 1
    lc = cfg.get("live") or {}
    if lc.get("batch_paths") and any(glob_hit(f, lc["batch_paths"]) for f in files):
        d = live_load(root, cfg)
        if len(d["batches"]) >= d["limit"]:
            print("pre-commit：" + live_line(d, lc.get("what", "真实验证")) + " 这次提交又是新的一批（" +
                  "、".join(lc["batch_paths"]) + "），先请用户看过（live ok --note），或记下免测原话（live waive --reason）。")
            return 1
    over = budget_overruns(root, cfg, only=set(files))
    if over:
        print("pre-commit：热页超篇幅（Vault AGENTS §2.2）：先把已完成的旧段落切进历史页、去重合并，再提交：")
        for o in over:
            print("   ", o)
        return 1
    if cfg.get("ledger", {}).get("file") and any(f.startswith(cfg["ledger"]["file"].rsplit("/", 1)[0]) for f in files):
        doc = ledger_load(root, cfg)
        if doc is not None and ledger_errors(doc):
            print("pre-commit：台账不合规：", "; ".join(ledger_errors(doc)[:5])); return 1
    if pc.get("test_cmd") and any(glob_hit(f, pc.get("test_when", ["*"])) for f in files):
        rc, txt = run_cmd(pc["test_cmd"], root)
        print("pre-commit 测试：", " ".join(txt.splitlines()[-2:]))
        if rc:
            print("pre-commit：测试未过，不能提交。"); return 1
    tm = pc.get("test_map")
    if tm:
        mods = tests_for(files, tm, root)
        if mods:
            rc, txt = run_cmd(tm["runner"] + mods, root, paths=tm.get("test_dirs", ["tests"]) + tm.get("src_dirs", []))
            print(f"pre-commit 相关测试 {len(mods)} 个模块：", " ".join(txt.splitlines()[-2:]))
            if rc:
                print("pre-commit：相关测试未过，不能提交。"); return 1
    return run_test_groups(files, pc.get("tests", []), root)


def run_test_groups(files: list[str], groups: list, root: Path) -> int:
    """`precommit.tests`: [{name, when, cmd, cwd?, per: "dir"?, needs?}] — run each group whose `when` matches a staged
    file; `per: dir` appends ./<dir> of each matching file (Go packages). A machine without the tool or the `needs`
    path (e.g. node_modules) skips that group with a note instead of blocking documentation commits."""
    for t in groups:
        hit = [f for f in files if glob_hit(f, t.get("when", ["*"]))]
        if not hit:
            continue
        name = t.get("name", " ".join(t["cmd"]))
        if t["cmd"][0] in ("python", "python3"):                # same interpreter on Windows (python) and Mac (python3)
            t = {**t, "cmd": [sys.executable] + t["cmd"][1:]}
        if t.get("needs") and not (root / t["needs"]).exists():
            print(f"pre-commit：本机缺 {t['needs']}，跳过「{name}」（装好依赖后会跑；CI 仍会跑）"); continue
        if not shutil.which(t["cmd"][0]) and not (root / t["cmd"][0]).exists():
            print(f"pre-commit：本机没有 {t['cmd'][0]}，跳过「{name}」（有该工具的电脑和 CI 会跑）"); continue
        cmd = list(t["cmd"])
        if t.get("per") == "file":
            cmd += [os.path.relpath(root / f, root / t.get("cwd", ".")).replace(os.sep, "/") for f in hit]
        if t.get("per") == "dir":
            cmd += sorted({"./" + Path(f).parent.as_posix() if Path(f).parent.as_posix() != "." else "."
                           for f in hit if (root / f).parent.is_dir()})
        exe = shutil.which(cmd[0]) or cmd[0]                    # Windows: npm is npm.cmd
        rc, txt = run_cmd([exe] + cmd[1:], root / t.get("cwd", "."), timeout=t.get("timeout", 900))
        print(f"pre-commit「{name}」：", " ".join(txt.splitlines()[-2:])[:300])
        if rc:
            print(f"pre-commit：「{name}」未过，不能提交。"); return 1
    return 0


def commit_problem(msg: str, changes: list[tuple[str, str]], root: Path, cfg: dict) -> str | None:
    """why a commit (message + [(status, path)]) breaks the rules, else None: protected files need `user-ok:`; other
    files need a cited ledger id whose `touches` cover them, or a `scope+:` line. Used by commit-msg and the audit."""
    prot = [p for s, p in changes if s[:1] in "MDR" and glob_hit(p, cfg.get("protect", []))]
    if prot and not re.search(r"^\s*user-ok:\s*\S", msg, re.M | re.I):
        return ("改动了受保护的原文/用户文件（.ai-guard.json 的 protect），提交说明要有一行 `user-ok: <用户原话与日期>`：" +
                "、".join(prot))
    sc = cfg.get("scope")
    if not sc or re.search(r"^\s*scope\+:\s*\S", msg, re.M | re.I):
        return None
    files = [p for _, p in changes if not glob_hit(p, sc.get("always", []))]
    if not files:
        return None
    doc = json.loads((root / sc["ledger"]).read_text(encoding="utf-8")) if (root / sc["ledger"]).is_file() else {}
    ids = set(re.findall(sc.get("id_pattern", r"\bQ\d+\b"), msg))
    known = {i["id"]: i for i in doc.get("issues", [])}
    cited = [known[i] for i in ids if i in known]
    if not cited:
        return "提交说明没写台账号（如 Q13），也没有 `scope+: 原因` 说明这次不属于任何台账行"
    allowed = [t for i in cited for t in i.get("touches", [])]
    outside = [f for f in files if not glob_hit(f, allowed)]
    if outside:
        return (f"这些文件不在 {', '.join(sorted(ids & set(known)))} 的 touches 里（修一处动了别处？）：" + "、".join(outside) +
                "。确属本次修复就加进台账该行的 touches；否则提交说明加 `scope+: 原因`")
    return None


def name_status(*args, root: Path) -> list[tuple[str, str]]:
    out = []
    for ln in git(*args, cwd=root).splitlines():
        parts = ln.split("\t")
        if len(parts) >= 2:
            out.append((parts[0], parts[-1]))
    return out


def cmd_commitmsg(args, root: Path, cfg: dict) -> int:
    msg = Path(args.msgfile).read_text(encoding="utf-8", errors="replace")
    why = commit_problem(msg, name_status("diff", "--cached", "--name-status", root=root), root, cfg)
    if why:
        print("commit-msg：" + why)
        return 1
    return 0


def audit_commits(root: Path, cfg: dict, limit: int = 200) -> list[str]:
    """commits that reached this checkout without passing the hooks (a machine without them, or --no-verify): every
    computer re-checks the commits it has not seen yet, from the commit that adopted ai-guard. The marker lives in .git
    (per checkout), so pulling another machine's work is checked here too."""
    if not cfg.get("scope") and not cfg.get("protect"):
        return []
    marker = Path(git("rev-parse", "--git-path", "ai-guard-audited", cwd=root) or ".git/ai-guard-audited")
    marker = marker if marker.is_absolute() else root / marker
    head = git("rev-parse", "HEAD", cwd=root)
    if not head:
        return []
    start = marker.read_text(encoding="utf-8").strip() if marker.is_file() else ""
    if not start or not git("cat-file", "-t", start, cwd=root):
        adopt = git("log", "--diff-filter=A", "--format=%H", "--", CONFIG, cwd=root).splitlines()
        start = adopt[-1] if adopt else head
    revs = [r for r in git("rev-list", "--no-merges", f"-{limit}", f"{start}..HEAD", cwd=root).splitlines() if r]
    out = []
    for sha in reversed(revs):
        msg = git("log", "-1", "--format=%B", sha, cwd=root)
        if skip_subject(cfg, (msg.splitlines() or [""])[0]):
            continue
        why = commit_problem(msg, name_status("diff-tree", "--no-commit-id", "--name-status", "-r", sha, root=root),
                             root, cfg)
        if why:
            out.append(f"{sha[:8]} {msg.splitlines()[0] if msg else ''}：{why}")
    try:
        marker.write_text(head, encoding="utf-8")
    except Exception:
        pass
    return out


HOOK = """#!/bin/sh
# installed by ai-guard (Vault 99-系统与后台/工具/ai-guard); edit .ai-guard.json, not this file
PY=python; command -v python >/dev/null 2>&1 || PY=python3
exec "$PY" "$(git rev-parse --show-toplevel)/.ai-guard/ai_guard.py" {cmd} "$@"
"""


def ensure_git_hooks(root: Path | None, force: bool = False) -> list[str]:
    """install pre-commit / commit-msg in this checkout when missing (hooks are not versioned, so every new clone
    or computer needs them; `session` calls this so the first start on a new machine heals itself)."""
    if not root or not (root / CONFIG).is_file() or not (root / ".ai-guard" / "ai_guard.py").is_file():
        return []
    hooks = Path(git("rev-parse", "--git-path", "hooks", cwd=root) or ".git/hooks")
    hooks = hooks if hooks.is_absolute() else root / hooks
    done = []
    for name, sub in (("pre-commit", "precommit"), ("commit-msg", "commitmsg")):
        h = hooks / name
        body = HOOK.format(cmd=sub)
        if (hooks / (name + ".local")).is_file() or (h.is_file() and "ai-guard" not in h.read_text(encoding="utf-8", errors="replace")):
            body = body.replace("exec ", f'"$(dirname "$0")/{name}.local" "$@" || exit 1\nexec ')
        if not force and h.is_file() and h.read_text(encoding="utf-8", errors="replace") == body:
            continue
        hooks.mkdir(parents=True, exist_ok=True)
        if h.is_file() and "ai-guard" not in h.read_text(encoding="utf-8", errors="replace"):
            h.rename(h.with_name(name + ".local"))          # keep a foreign hook; chain it
        h.write_text(body, encoding="utf-8", newline="\n")
        try:
            h.chmod(0o755)
        except Exception:
            pass
        done.append(name)
    return done


BLOCK_RX = re.compile(r"<!-- ai-guard:start.*?<!-- ai-guard:end -->\n?", re.S)


def repo_block(cfg: dict | None) -> str | None:
    """the shared 「开工第一步」 section every repo AGENTS.md carries (read natively by every AI client)."""
    v = find_vault(cfg)
    f = v / "99-系统与后台/工具/ai-guard/repo_block.md" if v else None
    return f.read_text(encoding="utf-8") if f and f.is_file() else None


def agents_with_block(text: str, block: str) -> str:
    if BLOCK_RX.search(text):
        return BLOCK_RX.sub(lambda m: block, text, count=1)
    lines = text.splitlines(keepends=True)
    i = next((k for k, ln in enumerate(lines) if ln.startswith("# ")), -1) + 1   # after the title …
    while i < len(lines) and not lines[i].strip():
        i += 1
    while i < len(lines) and lines[i].strip() and not lines[i].startswith("#"):  # … and its lead paragraph
        i += 1
    return "".join(lines[:i]) + ("\n" if i and lines[i - 1].strip() else "") + block + "\n" + "".join(lines[i:]).lstrip("\n")


def block_drift(root: Path, cfg: dict) -> bool:
    block, f = repo_block(cfg), root / "AGENTS.md"
    return bool(block and f.is_file() and agents_with_block(f.read_text(encoding="utf-8"), block) != f.read_text(encoding="utf-8"))


def cmd_install(args, root: Path, cfg) -> int:
    root = Path(args.repo).resolve() if args.repo else root
    cfg = load_config(root) if root else None
    if not root or not (root / ".git").exists():
        print("不是 git 仓库根：", root); return 2
    dst = root / ".ai-guard"; dst.mkdir(exist_ok=True)
    if HERE != (dst / "ai_guard.py").resolve():
        shutil.copy2(HERE, dst / "ai_guard.py")
    if cfg:
        ensure_git_hooks(root, force=True)
        block, ag = repo_block(cfg), root / "AGENTS.md"
        if block and ag.is_file():
            new = agents_with_block(ag.read_text(encoding="utf-8"), block)
            if new != ag.read_text(encoding="utf-8"):
                ag.write_text(new, encoding="utf-8"); print("AGENTS.md「开工第一步」已更新")
    print(f"ai-guard {VERSION} → {dst}；git hooks pre-commit / commit-msg 已装" + ("" if cfg else "（还缺 .ai-guard.json）"))
    return 0


# ---------------------------------------------------------------- this computer: AI entry files and client hooks
ENTRY_TARGETS = ((".claude", "CLAUDE.md"), (".codex", "AGENTS.md"), (".gemini", "GEMINI.md"), (".grok", "AGENTS.md"))
SHELL_TOOLS = "Bash|PowerShell|run_terminal_command|shell|exec_command"   # Claude Code / Grok / Codex shell tools


def home() -> Path:
    return Path(os.environ.get("AI_GUARD_HOME") or Path.home())


def guard_cmd(sub: str) -> str:
    return f'{"python" if os.name == "nt" else "python3"} "{HERE.as_posix()}" {sub}'


def entry_text() -> str | None:
    v, tpl = vault_root(), HERE.parent / "entry.md"
    if not v or not tpl.is_file():
        return None
    return tpl.read_text(encoding="utf-8").replace("{VAULT}", v.as_posix()).replace("{AI_GUARD}", HERE.as_posix())


def entry_drift() -> list[Path]:
    """installed AI clients whose global entry file differs from the Vault template (one rule source for all)."""
    text = entry_text()
    if text is None:
        return []
    return [home() / d / f for d, f in ENTRY_TARGETS
            if (home() / d).is_dir() and (not (home() / d / f).is_file()
                                          or (home() / d / f).read_text(encoding="utf-8") != text)]


def with_guard_groups(groups: list, matcher: str | None, sub: str, timeout: int) -> list:
    """the event's matcher groups with every ai-guard handler replaced by one current group (other tools' kept)."""
    kept = []
    for g in groups or []:
        hs = [h for h in g.get("hooks", []) if "ai_guard.py" not in h.get("command", "")]
        if hs:
            kept.append({**g, "hooks": hs})
    group = {"hooks": [{"type": "command", "command": guard_cmd(sub), "timeout": timeout}]}
    if matcher:
        group = {"matcher": matcher, **group}
    return kept + [group]


def hook_plans() -> list[tuple[Path, dict]]:
    """(file, wanted JSON) for each installed client that runs Claude-style command hooks."""
    plans = []
    for d, fname, ss_match, tool_match in ((".claude", "settings.json", "startup|resume|compact", SHELL_TOOLS),
                                           (".codex", "hooks.json", None, None)):
        if not (home() / d).is_dir():
            continue
        f = home() / d / fname
        cur = json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
        want = json.loads(json.dumps(cur))
        hk = want.setdefault("hooks", {})
        hk["SessionStart"] = with_guard_groups(hk.get("SessionStart"), ss_match, "session", 60)
        hk["PreToolUse"] = with_guard_groups(hk.get("PreToolUse"), tool_match, "heavy", 15)
        plans.append((f, want))
    return plans


def cmd_machine(args, root, cfg) -> int:
    text = entry_text()
    if text is None:
        print("只能用 Vault 里的那份运行（需要同目录 entry.md）：", HERE); return 2
    todo = []
    for f in entry_drift():
        todo.append(f"入口文件 {f} 与 Vault 模板不同")
        if args.write:
            f.write_text(text, encoding="utf-8")
    if args.cmd == "machine":
        for f, want in hook_plans():
            cur = json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
            if cur != want:
                todo.append(f"钩子 {f} 缺 ai-guard session/heavy")
                if args.write:
                    f.write_text(json.dumps(want, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        todo.append("Grok 读取 ~/.claude/settings.json 的钩子（首次在项目里用 /hooks-trust 信任）；"
                    "Codex 新钩子首次启动时要在 Codex 里确认信任；Gemini 只做讨论，不装钩子。")
    for x in todo:
        print(("已更新 " if args.write and not x.startswith(("Grok", "Codex")) else "") + x)
    if not todo:
        print("本机入口文件与钩子都已是最新")
    return 0 if args.write or not any(x.startswith(("入口", "钩子")) for x in todo) else 1


def main(argv=None) -> int:
    utf8_stdout()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("session"); sub.add_parser("heavy"); sub.add_parser("precommit")
    p = sub.add_parser("commitmsg"); p.add_argument("msgfile")
    p = sub.add_parser("live"); p.add_argument("action", choices=["status", "check", "bump", "ok", "waive"])
    p.add_argument("--what"); p.add_argument("--note"); p.add_argument("--reason")
    p = sub.add_parser("ledger"); p.add_argument("action", choices=["check", "write", "summary", "changed", "find"])
    p.add_argument("words", nargs="*")
    p = sub.add_parser("install"); p.add_argument("--repo")
    p = sub.add_parser("machine"); p.add_argument("--write", action="store_true")
    p = sub.add_parser("entries"); p.add_argument("--write", action="store_true")
    p = sub.add_parser("doctor"); p.add_argument("--fix", action="store_true")
    sub.add_parser("ship"); sub.add_parser("version")
    a = ap.parse_args(argv)
    root = repo_root(); cfg = load_config(root)
    if a.cmd == "version":
        print(VERSION); return 0
    if a.cmd == "session":
        try:
            return cmd_session(a, root, cfg)
        except Exception as exc:
            print(f"ai-guard session error: {exc!r}"); return 0
    if a.cmd == "heavy":
        return cmd_heavy(a, root, cfg)
    if a.cmd == "install":
        return cmd_install(a, root, cfg)
    if a.cmd in ("machine", "entries"):
        return cmd_machine(a, root, cfg)
    if a.cmd == "doctor":
        return cmd_doctor(a, root, cfg)
    if not cfg:
        print(f"{root or Path.cwd()} 没有 {CONFIG}"); return 0 if a.cmd in ("precommit", "commitmsg") else 2
    return {"precommit": cmd_precommit, "commitmsg": cmd_commitmsg, "live": cmd_live, "ledger": cmd_ledger,
            "ship": cmd_ship}[a.cmd](a, root, cfg)


if __name__ == "__main__":
    sys.exit(main())
