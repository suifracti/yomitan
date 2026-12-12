# 前后端范围与数据约定

2026-12-12 从 [路线](roadmap-2026-10.md) 原样拆出。

## 后端范围（原阶段分工为 GPT）

顺序：B1 → B3 → B2+B8 → B6 → B5 → B9 → B4（测得慢才做）→ B7。

- **B1 记录索引**
  - 索引存在 cache_dir 的 `.study-index.json`，不放进 Vault。
  - 每条记录存：mtime、size、word、lemma、media_key（复用 `media_key_of`）、videoTime、mastery、各卡阶段、noteId、义项键。
  - 按 mtime 增量更新。
  - Anki 侧仍只为当天编辑和未关联候选读笔记详情。对已经读到的字段与关联比较内容，不依赖秒级或缺失的修改时间；没变化不反复改笔记，首次建立基线不回写。
  - 自动同步见过已关联的卡，才在现有桥缓存记下 Anki 账户。之后换账户时暂停自动同步、逐条核对与今日计数，不推进同步进度；切回后继续。有账户可核时，对读到的批次笔记内容再确认账户，逐条核对写入笔记或卡片前也确认。它挡不住在请求已发出后才发生的切换。全新缓存、没有返回账户名的旧 AnkiConnect 不据此判断。不加设置、不迁移笔记或卡片。
  - 明确关联本人已有的卡，即使没有学习标签，也只按已记下的 Anki 笔记号检查存在与编辑。同步的是这张卡的正背文字，不把原句、标签或排程改成本条记录的；文字没改，不重写原卡 HTML。
  - 已关联记录改过但断线或核对失败，要留到下一轮，成功后才清除。只记原目标和记录编号；不重建已删笔记、不为纯笔记制卡，不自动处理两边的冲突。
  - `word_status`、`video_words`、`auto_sync` 的变化检测、`libraryList` 改读索引；接口不变。
  - 学习库找旧原句：`libraryList` 可选 `query`，在所选分类的索引记录里按词、原形、中文义、原句、译文、来源或笔记路径查找，先匹配再分页。可用空格组合线索（如「charge 收费」），每条线索都得在同一条记录里。完整词头或原形、连续短语优先，保留同词不同原句。新桥返回 `canSearch:true`，命中可带 `searchHit:{label,text}`；旧桥仍只搜已读取部分并说明。搜索不查 Anki、不写笔记、不另建索引。
  - 「找字幕」和学习库的文字搜索接受键盘撇号、连字符代替弯撇号和常见长短连字符。只影响搜索比较，不改显示的原文、词的归属或完整来源 URL 判定。
  - 性能：2000 条记录，一轮自动同步 < 300 ms。
- **B2 真实掌握度**：随自动同步，用 `cardsInfo` 读 interval 和 lapses，填入下面约定的 `libraryWordStatus` v2；不新增轮询。
- **B3 体检与同步脚本**
  - 新增 `bridgeHealth` 动作（格式见下）。
  - 安装器写入真实的文件清单。
  - 新增 `dev/sync-local.py`：
    - 只同步日常扩展目录和 `~/Library/Application Support/EnglishStudyTranslator`；
    - 运行中的桥必须等于上一个提交，才按字节同步；
    - 拒绝写入冻结的发行包（`english-study-extensions/local-bridge`、`asbplayer`）。
  - 生成 `ext/js/study/bridge-manifest.json`（桥文件名 → sha256），供 F6 比对。
- **B8 义项与卡点**：
  - 记录增加 `entry.sense` 和 `contextMiss`；
  - 搭配存成 `expression` 条目并链接原词；
  - 词笔记新增「义项」小节；旧笔记不迁移。
  - 学习库「用旧原句辨词义」：在「全部」搜已保存的词或词形时，若同一原形有两个明确不同意思和可区分的原句，`libraryList` 首页可带一对 `practicePair`（原记录 ID 与词句、短义、来源）。同一句曾存过不同义项，不拿来出二选一。点入口后先选词义，再看当时记的意思和出处；续学走原 ID。不用模型、不打分入库、不改 Anki。旧桥不返回这一对时只显示原来的搜索结果。
  - 查词卡中已存的英语词可点「用旧原句练这个词」；学习库按已经确认的原形找记录，优先打开现有辨义／用法练习。没有合适的两句时，可用这个词已存、只有一处空位的原句做填空；不要拿仅在原句或来源里提到它的其他词出题。没有合适材料就留在搜索结果。入口只读，只传单词，不传当前原句或出处。
  - 动作见下。
- **B6 测试债**：修好上表第 8 行列出的后端项。
- **B5 统一 ASB 路径**：字幕记录也能制卡、双向同步；授权校验保留，只作来源证明。
  - 首次字幕来源仍从私有校验链取得，网页不能伪造 `subtitleSource` 或 `cueAuthorization`。已保存记录按 ID 使用普通显式制卡、补充和双向同步；旧来源快照保持不变。可选的内部授权若携带，仍须匹配该记录的来源。
  - 「记住它」同样只保存笔记，不再为 ASB 自动择卡；旧待交任务只能重试已经确认的卡，不重发模型。编辑后的原句属于学习字段，原始字幕证明不随之改写。
- **B9 今日回顾数据**：新增 `ankiToday` 动作。
- **B4 常驻连接**：先测冷启动耗时，超过约 150 ms 才改成懒连接的常驻 port；空闲 60 秒断开。
  - 内部 `bridgePing` 只返回 `{ok:true,pong:true}`，用于隔离浏览器的真实 `connectNative` 启动测量；不读配置、笔记、Anki 或模型，也不进入前端功能列表。
- **B7 AI 批改**：新增 `practiceCheck` 动作，默认关闭，沿用现有额度上限。

## 前端范围（原阶段分工为 Claude）

1. F1 拆分阅读器 + F2 虚拟列表 + F8 修复抖动
2. F9「认识却卡住」提示 + F3 多档标色、遇见次数、悬停释义
3. F4 挑句（i+1）与视频难度
4. F5 本地视频与 iframe 播放器
5. F6 系统状态页 + F7 今日回顾 + B7 的批改界面（未开启时隐藏）

## 数据约定

### `libraryWordStatus` v2（B2 + B8 → F3 / F4 / F9）

后台读取包含手动认识/忽略的 `libraryWordStatus`，存到 `chrome.storage.local.studyWordStatus`，格式为 `{at, version, words, phrases}`。网页、词卡和字幕都用这一份结果；较早发起的刷新不能盖掉较晚的撤销，状态相同不重写也不触发重标。与视频词表共用本机分帧；这个动作通过 `wordStatusFrames: true` 协商，旧桥拒绝则沿用原请求。所有词和搭配收齐才发布，断连保留上次成功的结果。

```json
{
  "version": 2,
  "words": {
    "brick": {"s": "learning", "iv": 3, "lapses": 0, "senses": 1, "gloss": "砖"},
    "run":   {"s": "partial",  "iv": 40, "lapses": 1, "senses": 2, "gloss": "跑；经营"}
  },
  "phrases": {
    "run into": {"s": "learning", "gloss": "偶遇"}
  }
}
```

字段说明：
- `s` 的取值：
  - `new`：已保存，还没有卡；
  - `learning`：有卡，间隔 < 21 天；
  - `shaky`：近 30 天遗忘过，或用户点了「一时没认出」；
  - `familiar`：所有义项的卡间隔都 ≥ 21 天；
  - `known`：familiar，并且有第 3 阶段的卡；
  - `partial`：部分义项是 familiar 或 known，另一部分是 new、learning 或 shaky。
- `iv`、`lapses`：这个词所有卡里的最小间隔（天）和总遗忘次数；没有卡时省略。
- F4 另读可选 `newSense:true`：从已有 newSense 卡点事件得出，表示本人选过新意思；不改变原掌握度分档，不新增记录或配置。
- `gloss`：≤ 40 字的已存中文短义，给网页悬停和字幕推荐共用；部分掌握时优先展示还在学的意思，不能含句子、笔记或来源。完整义项仍从 `libraryWordSenses` 取。
- `lemma`（可选）：已存的不同拼写确实归属于同一原形时给出。字幕在学词计数、挑句和已制卡原句的排除都按这个词，不多占位置；点「制卡」仍查字幕里原本的词形和句子。旧桥没给时沿用命中的词。
- 复习数据仍在原自动同步的一轮内读取。首次按卡号分批；之后用 Anki 的修改时间对照，只为新增或有变化的卡取完整详情，缓存只留卡号、归属和复习数字，不留题面。旧缓存没有修改时间就重新读；旧 AnkiConnect 不提供修改时间时沿用原读法。最近遗忘用 `rated:30:1`（Again）判断，不从累计 lapses 猜发生日期。断连保留上次数据，没读到间隔不算已掌握。
- 「可以加会用卡」沿用十分钟一次的提醒：这条记录确实关联的认词或理解卡中，有一张间隔达到 21 天即可；已有或在等确认的会用卡不重复推荐。不从复制过的标签猜归属，不读笔记正文；没记卡型的老记录只按其已关联的笔记号查阶段标签。仍只返回记录编号和词，不自动制卡。
- 键名：小写的 word 和 lemma 都写入。已记录为同一原形的词形，查看义项、手动认识和撤销都作用于同一个词；复习间隔和每个义项的进度不改。旧的单独拼写标记也能读，撤销时不在另一词形留下覆盖。不靠截词尾推测笔记归属。
- 兼容：旧格式（`words` 的值是字符串 `"learning"`/`"known"`）前端照常处理。

### 义项与卡点（B8 ↔ F9，词卡在扩展页面内调用）

#### `libraryWordSenses`

请求：

```json
{"action": "libraryWordSenses", "word": "run", "language": "en"}
```

返回：

```json
{
  "senses": [{"key": "run#1", "gloss": "跑", "s": "known", "contexts": 2, "cards": 3, "recordIds": ["…"]}],
  "phrases": [{"text": "run into", "gloss": "偶遇", "s": "learning", "recordId": "…"}],
  "misses": {"newSense": 1, "collocation": 0, "structure": 2, "recall": 1}
}
```

#### `libraryContextMiss`

请求：

```json
{"action": "libraryContextMiss", "word": "run", "lemma": "run", "language": "en", "kind": "newSense", "senseKey": "run#1", "sentence": "…", "url": "…", "videoTime": 12.5}
```

- `kind` 的取值：`newSense`、`collocation`、`structure`、`recall`。
- 只追加一条事件（时间、kind、相关记录 ID），不建卡。
- 声称卡在一条已存原句时，按实际词形、原句、来源和已存整秒位置唯一匹配；同一句有多个义项时按已确认义项核对。未找到原句但只有一个明确义项时，仍可记该义项的卡点；义项也分不清时不替用户归到第一条笔记。
- `recall`：把 `senseKey` 对应的义项计为 shaky，持续 30 天。
- 学习库「最近没认出」只显示 30 天内主动点「一时没认出」、且当时确切对应本条原句的记录，最新卡点优先，可用现有填空练一轮。不给旧的不确定卡点补归属，已标认识的词不进入此列表。只读，不添加复习记录、不改排程。
- 返回：`{"ok": true}`。

#### 保存新义项或搭配（沿用 `librarySave`，`entry` 新增可选字段）

- 新义项：`entry.sense = {"key": "new", "gloss": "经营"}`。由桥分配真正的键（`<lemma>#<n>`）；这个义项的掌握度从 `none` 开始。
- 搭配：`entry.kind = "expression"`、`entry.word = "run into"`、`entry.baseWord = "run"`。
- 不带这些字段时，行为和现在完全一样。
- 不改旧记录 ID，不批量迁移。旧语境在只读汇总中使用稳定的默认义项键；新带 `sense` 的记录 ID 纳入实际义项键，因此同句的新义项也不会继承旧卡掌握度。重复 `new` 保存按同语境和 gloss 复用已分配键，指定已有键则关联该义项。卡点事件附在已有的相关词记录上（优先当前语境/指定义项），不因点卡点而另建笔记或卡片；没有已保存词记录时提示先保存。
- 默认 `#1` 留给未细分的旧/普通语境，显式新义项从 `#2` 分配，避免以后一次普通保存误并入已经学会的新义项。最近 Again 的时间范围采用 [Anki 官方搜索语法](https://docs.ankiweb.net/manual/searching)。

#### `senseMatch`（可选，用模型，默认关）

请求：

```json
{"action": "senseMatch", "word": "run", "sentence": "…", "contextMeaning": "经营", "config": {"model": "…", "effort": "low"}}
```

返回：

```json
{"match": "run#2", "confidence": 0.8}
```

- 不属于已学义项时，`match` 为 `"new"`。
- 结果按 word + 句子哈希缓存。

### `bridgeHealth`（B3 → F6）

请求：`{"action": "bridgeHealth"}`。返回：

```json
{
  "files": {"study_translator.py": "<sha256>"},
  "python": "3.14.0",
  "vault": {"ok": true},
  "anki": {"ok": true, "version": 6},
  "appleTranslate": true,
  "autoSync": {"at": 0, "synced": 0, "conflicts": 0},
  "errors": [{"at": 0, "action": "librarySave", "message": "…"}]
}
```

- `errors` 最多 20 条，只含动作名和错误文案，不含学习内容。
- `vault.ok` 检查「保存与复习」当前已保存的英语笔记位置；与该页的「只读检查」共用路径检查，不拿安装时的旧 Vault 代替。失败可返回不含路径的 `vault.message`；旧桥没有该字段时沿用原提示。只检查目录条件，不读取笔记、不试写文件，尚未创建但可写的记录目录可以使用。
- F6 拿 `files` 和扩展内的 `js/study/bridge-manifest.json` 比对；不一致时，提示运行 `python3 dev/sync-local.py`。
- `bridge-manifest.json` 列出受版本控制且实际安装的 Python 桥模块；`bridgeHealth.files` 计算运行目录的实际字节（可另外含已编译的 `apple-translate`）。安装器的清单同时记录该可选二进制。体检不读取笔记正文；错误摘要只存动作和不含学习原文的固定错误文案。
- `sync-local.py` 先核对运行桥的全部模块与上一个提交一致；扩展只同步本批 Git 变更的源码文件，不覆盖无关的本机 UI 改动，也不删除文件或读取 Chrome 存储。

### `ankiToday`（B9 → F7）

请求：`{"action": "ankiToday"}`。返回：

```json
{"due": 23, "reviewed": 40, "newDue": 5, "decks": ["外语"]}
```

- 只统计设置里的学习牌组。
- Anki 没开时返回 `{"paused": true}`。
- `due` 为今天待复习和待学习数量（不含新卡），`newDue` 为调度器给出的新卡数量；`reviewed` 按 Anki 学习日统计今天答过的不同卡片。只查询当前设置的默认牌组和分类牌组，父牌组已涵盖的子牌组不重复相加；不创建缺失牌组、不改变当前牌组或排程。
- `getDeckStats` 只请求筛选后的牌组，返回的每个牌组编号各算一次；子牌组的显示名可能只有末级名称，不能用它再匹配完整路径。没有返回的牌组计零。

F7 的显式 `ankiOpen` 请求仅含 `{action:"ankiOpen"}`，返回 `{opened:true}`；只调用 AnkiConnect `guiDeckBrowser`，不建卡、不改排程。旧桥没有此动作时按钮显示未打开，不影响学习库。

### `practiceCheck`（B7，可选）

请求：

```json
{"action": "practiceCheck", "id": "<记录ID>", "kind": "make-sentence", "prompt": "…", "answer": "…", "config": {"model": "…", "effort": "low"}}
```

- `kind` 为 `make-sentence` 或 `produce`。

返回：

```json
{"verdict": "almost", "corrected": "…", "reason": "一句话说明"}
```

- `verdict` 的取值：`good`、`almost`、`wrong`。
- 结果追加到该记录笔记的「练习」小节，一次一条；不建卡，不改排程。
- 默认关闭：沿用 `settings` / `saveSettings` 的 `studySettingsV2`，新增 `practiceEnabled`（缺省 false）；扩展服务在未开启时拒绝 `practiceCheck`，开启后仍只在明确点击时调用。Native 的 `config` 仍严格只有 model/effort，不把 UI 开关混入。
- prompt 与 answer 各 1–2400 字；仅提供选中记录的词、原句、含义和译文给模型，不发送路径、整篇笔记或其他语境。复用原模型校验、100 秒超时、单请求锁与用量记录；账号本身的额度不足仍由现有模型链报错，当前没有独立的数字配额设置，不另造额度系统。
- 同一材料、题目、答案和模型设置的重试不重复追加。已完成的结果可在原 cache_dir 临时保留，落笔记失败时仍返回批改结果，另带 `saved:false,error:"…"`；再次明确点击同一请求可重试写入，不重新调用模型。前端不得自动重发付费请求。成功返回原三字段，无需新增数据表或卡片。

### 纯前端存储（无需后端）

- `studyEncounters`：遇见次数。格式为 `{词: {n, days: {YYYY-MM-DD: n}, sites: [域名哈希…≤20]}}`，只保留 30 天；不存网址或句子。
- `studyVideoState`：每个视频的偏移和进度（已上线）。
