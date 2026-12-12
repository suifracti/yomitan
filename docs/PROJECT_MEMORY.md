# 外语学习系统｜项目记忆

规则见 [AGENTS](../AGENTS.md)。任务/结果沿用 [youtube-study-wiring](youtube-study-wiring.md)，产品范围沿用 [roadmap-2026-10](roadmap-2026-10.md)，不要另建第二份当前任务表。

## 按用户说法找经验

先读此索引，再读命中的条目正文与实际实现；索引只帮助定位，不替代原因和证据。无匹配时再查项目任务源、相关差异和历史，不能因此断言以前没做过。

| 用户说法或本次触及范围 | 到哪里找 |
|---|---|
| 翻译长段落时把一个词拆开了 | L-010；`translationChunks`，整页和粘贴文字都先保句界。[长篇翻译](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-长篇翻译不从单词中间切开) |
| B站多P、第二P字幕错了；改选集/字幕来源/缓存 | L-001；ext/js/study/web-video-site.js 的 bilibiliSources |
| 同一 B 站选集换网址后，字幕栏和学习库的已记词数不同 | L-007；study-service 的 libraryVideoWords、study_settings.video_words |
| 生成视频小结后想直接看记过的词义和整句译文 | L-007；`video_words(summary_vault=…)`、`VideoLibrary.write_summary`；不重翻、不把详细内容跨库复制。[视频小结](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-视频小结带上已存词义和译文) |
| 记笔记、制卡、保存/同步；两张听写卡播放同一段、同词不同原声；只在Anki、重建、需处理 | L-002；StudyLibrary.sync_cards、study_sync.orphan_action；docs/youtube-study-wiring.md |
| Anki 换了账户，一批已有的卡突然显示被删；读卡期间切了账户 | L-002；study_settings.auto_sync、study_sync.sync_profile / reconcile |
| 切了 Anki 账户后，旧列表的卡片编号在另一边也存在 | L-002；`orphanAccount` 核显示用的账户，`orphan_action` 读卡前后核当前账户。[恢复归属](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-只在-anki-恢复时不认错账户) |
| 一张卡不见了，处理时别拆掉同一条笔记的正常卡 | L-002；`repair_link` 只改待处理的卡，保留其他卡的关联和笔记手写改动。[单卡修复](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-只处理出问题的那张卡) |
| 只记得中文意思、视频标题或几个词，找不到以前那句 | L-002；study_index.indexed_page、study-library.js 的 loadPage |
| 手里有视频或课程链接，想用关键词找该素材里记过的原句 | L-002；study_sources.source_search_parts / source_search_time、study_index.indexed_page |
| 切分类还在读上一个分类；收藏或刷新一条后，旧记录混进新搜索 | L-002；`pages/study-library.js` 的 `loadPage`、`refreshSavedWords` 和 `recordResultScope` |
| 模板说兼容但题面还是旧的；怎么换回自己的卡面 | L-002；study_cards.review_view_state、tools/apply-study-card-view.py |
| 今天还有到期的卡，学习库和角标却是 0 | L-002；study_stats.anki_today、getDeckStats 的牌组编号 |
| 删除或改名复习牌组后，学习库却说今天已完成 | L-002；ankiToday 的 decks、study-library.js 的 refreshToday |
| YouTube HTTP 200 但字幕空；截取有内容却没载入；capture / refetch | L-003；youtube-caption-capture.js、YoutubeReader.start / _load |
| 明明手选了法语，字幕却还在英语或读的是另一条法语 | L-003；captionCaptureKey、YoutubeReader._load 的已选轨道与英语兜底 |
| TED 自动选了库尔德语；英语轨消失；一批字幕预取 | L-004；WebVideoSite.remember / sources、languageHint、guessLanguage |
| TED 广告后没有字幕行或当前句；播放器换 video | L-005；YoutubeReader.start / _rebindVideo |
| 刷新后字幕语言丢了；找不到继续按钮；进度/偏移互相覆盖 | L-006；YoutubeReader._loadWeb / _restoreVideoState、WebVideoSite.load、subtitle-prefs.js |
| 没字幕或关了画面字幕，普通网页打不开字幕栏 | L-006；`YoutubeOverlay._dockLauncher` 在「学」旁，不依赖当前字幕行；`canOpenVideoDock` 共用窄 iframe 限制。[入口回归](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-普通网页没有字幕也能打开字幕栏) |
| 字幕空档没记进度，回听旧句或录原声把下次继续位置拉回去 | L-006；YoutubeReader._onTime / _saveProgress、YoutubeStudyContext.isTemporaryPlayback |
| 跟读暂停后拖了进度条，旧倒计时却启动了播放 | L-006；YoutubeReader.shadowPausedId、YoutubeOverlay._onPlaybackChange |
| 网页明明有 en-GB／en-US，自动却先读别的字幕；首选读不了时无字幕 | L-006；WebVideoSite.sources 的语言顺序、load 的可读轨道退回 |
| 普通网页播放器后来才加入字幕轨，初次没找到后一直空着 | L-006；`WebVideoSite.watch` 监听当前播放器的字幕轨，`_loadWeb` 收尾再检查。[晚出现的轨](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-普通网页能接上晚出现的字幕轨) |
| 导入双语 ASS，显示两倍行数，英文点不动 | L-006；subtitle-formats.splitBilingual、YoutubeReader._useCues |
| 刚导入本地字幕，突然被晚到的网站字幕替换 | L-006；YoutubeReader.importText 和正在载入的控制器 |
| 下载的字幕 JSON 导入时说没有时间，或者丢了原译文／偏移 | L-006；YoutubeReader.download、subtitle-formats.readStudyExport |
| 只翻了一部分再下载双语 VTT，导回后中文混进原文或轨道变成英语 | L-006；SubtitleSession.exportVtt、subtitle-formats.restoreStudyRows |
| 长视频只记得一个词或一句中文，想跳回那句字幕 | L-006；YoutubeReader._renderCaptionRows、CaptionList、原时间按钮 |
| 明明听见一个完整短语，字幕拆成几行就搜不到了 | L-006；SubtitleSession.search 复用 groupForReading |
| 键盘写 I'm 或连字符，找不到原文里的 I’m 或不同的连字符 | L-006；字幕栏和学习库共用 foldSearchPunctuation，桥索引用 search_form |
| 视频已记词补卡丢来源、时间跳回零、章节链接失效；重复台词或重开丢旧解释 | L-007；study_sources.py、YoutubeReader._openSavedWord、openStudyRecord、studyResumeParams |
| 在原视频不看字幕，先听自己保存的句子；听完回哪一条笔记 | L-007；YoutubeReader._beginListening、YoutubeStudyContext.play、openStudyRecord |
| 视频回听点看原句，笔记存过中文却只显示英文 | L-007；`libraryVideoWords(cue)` 与 YoutubeReader._beginListening 的揭晓 |
| 想只重听刚才没听清的句子 | L-007；YoutubeReader._beginListening 的本轮队列 |
| 回听完想直接听写，不先录音或制卡 | L-007；`study-dictation.js` 复用学习库核对，视频仍读原播放器。[回听听写](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-字幕回听时可以直接听写) |
| 字幕回听想慢一点，按 Shift+S 却退出听写 | L-007；`captionShortcut` 先给当前练习；按钮和快捷键走同一题、同一句尾和原倍速恢复。[练习内慢放](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-字幕回听练习可以慢速重听) |
| 从学习库或复习答案回原视频听这一句，不只是跳到秒数 | L-007；makeVideoListenButton、videoListenUrl、openVideoListening、claimVideoListening |
| 词已经记了，却没录当时的原声；补录时不想改自己的解释 | L-007；canSupplementAudio、YoutubeReader.lookupCaption、mountStudyLibrary |
| 原网页打不开，想播放已附在笔记里的原声 | L-007；study_media.read_audio、libraryAudioRead |
| 听写题开着时重录了原声，旧题却播成新版声音 | L-007；study-library.js 的 playSavedAudio、附件 sha256 |
| 录音后说已保存却不能制卡，或点取消时附件其实已送出 | L-007；display/study-library.js 的采集和保存阶段、savedAudioAttachment |
| 只用学习库听写，不启用 Anki 时怎样保存原声 | L-007；display/study-library.js 的 openAudio 和 captureAudio |
| 笔记已经改句，却还播放或用旧原声制卡 | L-007；study_media.context_matches、require_audio、audioContextChanged |
| 同步改了一张已送达原声卡的字幕，或把该卡的手改变成整条笔记的原句 | L-002；study_sync.reconcile、QUESTION_CLIP |
| 同一视频记了很多句，想按时间一起回听 | L-007；openVideoListening 的 wholeVideo、libraryVideoWords 的 sourceUrl |
| 视频记了很多长句后，已记词、推荐或整轮回听读不到 | L-007；study_translator.write_frame、study-client.nativeStudyCall |
| 字幕栏开着时记词或制卡，已记张数和推荐没有变化 | L-007；StudyService 的确认回执通知、YoutubeReader._loadWords |
| 视频里的词已经制过卡，想直接打开当时的笔记 | L-007；`_loadWords` 的词名按原记录号打开，不展开制卡。[已记词入口](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-视频已记词可直接打开原记录) |
| 回听完一句却多播了下一句开头；Shift+S 后没有恢复原速 | L-007；YoutubeStudyContext.playRange 的媒体时钟、句尾定时和倍率恢复 |
| 视频暂停时点循环不播放，循环回到句首太晚 | L-007；YoutubeReader.toggleLoop、YoutubeStudyContext.playRange 的 repeat |
| 搜到跨行短语，想一次听完，不想逐行点时间 | L-007；SubtitleSession.search 的命中范围、YoutubeReader._playCaptionRange |
| 普通文章来源只开到顶部，找不到当时选的句子 | L-007；study_sources.article_href、study-library.js 的 createSourceLine |
| 读回同一篇文章或同一视频选集，想找同来源的原句 | L-007；WordMarks.openPageWords、study_index 的 source 筛选、page_source_key |
| 本地视频的已记词、小结和听写混入别处的同名文件 | L-007；学习库的 librarySource、study_sources.page_source_key、StudyService 的 localVideoSource |
| 普通本地文件被当成视频来源；合法本地视频存不进笔记 | L-007；study_library_core.source_url、study_sources.media_key_of |
| 想按看过的文章或视频找原句、原声，或只复习这份素材的卡点 | L-007；学习库「按素材」、study_index.indexed_sources / indexed_page |
| 想直接在「按素材」挑一篇有译文的文章练理解 | L-007；素材卡的 translated、libraryList(practice: 'translation') |
| 字幕搜索没有结果，切去练已存原句却播不出 | L-007；YoutubeReader._beginListening 按匹配的原句时间直接回听 |
| 合并或拆开字幕后，旧视频原句无法回听 | L-007；YoutubeReader._beginListening、原始轨与 groupForReading |
| 课程在同一播放器切章节，上一课字幕或词表还在／小结混课 | L-007；media-key.pageSourceKey、YoutubeReader._sync、StudyService 的 libraryVideoWords |
| 在视频里想直接打开已记的原句；倒着记的句子，复习想按视频顺序 | L-007；openPageLibrary 和 study_index.indexed_page |
| 字幕播到这句，想找当时记的哪个词义，不想翻完整词表 | L-007；YoutubeReader._addCueNotes、libraryVideoWords 的 cue |
| 已经从字幕打开旧笔记，怎样不退回视频就开始同素材复习 | L-007；study-focus 的来源区、createSourceLibraryUrl |
| 没装词典或查不到词，已存笔记却写「暂无中文释义」 | L-007；study-focus 的已保存解释、study-translation 的恢复轮次 |
| 切换词典配置后，打开旧笔记，追问和保存却用另一种语言 | L-007；study-data.savedStudyLanguage、Display._setContentTermsOrKanji |
| 批量记词到一半报错，不知道存了几个；原地换文章后不该补到新页 | L-012；WordMarks._remember、study-service.js 的 pageWordsSave |
| 重复评论被删后词消失；链接或斜体里的词只带一个词；换了旁边原句却还能存旧句 | L-012；WordMarks.pageWords、_sentence 和提交时的原句快照 |
| 点完成后又拨了开关，同一词既标为认识又准备存笔记 | L-012；`WordMarks.openPageWords`，两种选择在同一次点击固定。[批量提交](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-本页生词按点完成时的选择提交) |
| 法语进了本页生词；英语后来加载却没标 | L-012；WordMarks 的语言判断、首次英文扫描按需载入等级词表 |
| 换文章或原地换掉选中文字，旧「译」按钮或旧卡片还在 | L-012；PageTranslate.showSelection/openSelection、study-service.js 的 pageSentenceSave |
| 同词同句两个意思；打开后一条后，前一条的追问串到它 | L-002；study-journal.js 的 conversationKey、StudySync.bind / learned |
| 换浏览器后旧问答只留在笔记，词卡学习历史看不到 | L-002；readStudyRecord、study_library_core.saved_learning_turns |
| 只打开已存笔记，却查询相关词或 Anki | L-002；`libraryRead`、`includeRelated` |
| 学习库能找到笔记，点开时却逐份读单词文档 | L-002；`YomitanLibrary.indexed`、`RecordIndex` |
| 另一端已改释义，刷新词卡仍显示旧内容／「记住它」盖回去 | L-002；search-main 的笔记编号恢复、study-library.rememberNote、StudyService.rememberEntry |
| 等待补交期间又改了同一条笔记；重连后旧改动不该覆盖 | L-002；StudySync 现有队列、study_sync.update 的 ifUnchanged |
| 自动同步还在读 Anki，Obsidian 里再改了一次，旧答案却送到了卡上 | L-002；study_sync.reconcile 在 updateNoteFields 前核原语境版本 |
| 问 AI 之后笔记原来的解释被换掉 | L-002；StudySync.learned、study_sync.update 的 fillMissing |
| 收起后同词同句只剩一个标签，或者切回时追问、手编卡题面丢了 | L-002；study-word-tabs.js、study-library.js、study-data.js 的 savedStudyRecordId |
| 开了网页翻译后，「带上邻句」拿到的是中文译文 | L-007；DOMTextScanner.getElementSeekInfo、PageTranslate.render |
| 换视频后出现上一段字幕；同一播放器换课仍翻译上一课 | L-008；YoutubeReader._load / _loadWeb、_generation、_syncIfSourceChanged |
| 改一种卡要改哪里；卡型显示“既有卡片”；补卡跑进了大牌组 | L-009；local-bridge/study_cards.py、study_sync.card_target |
| 切了翻译服务又变回去；改字幕外观影响翻译选择 | L-010；subtitle-prefs.js、StudyService 的写队列、translation-engines.js |
| 另一个标签拖动悬浮球后，显示方式或本站显隐变回去 | L-010；page-prefs.js、StudyService 的设置写队列 |
| 长句翻完后改字幕显示，结果又空了／刷新想继续读译文 | L-010；study-translation 的 prepareParallelSentence、paintSentenceTranslation |
| 问过 AI 后手动点「记住它」，笔记的原句译文变了 | L-010；study-translation 的 translationFor |
| 翻译中途切轨后「翻译全文」一直灰色；确认条留着不走 | L-010；YoutubeReader._finishTranslation、confirmTranslation |
| 字幕切到合并或逐条后，明明没改的句子也要再翻 | L-010；YoutubeReader._present、按同一轨的原行和时间恢复译文 |
| 字幕正在翻，查词卡又把同一句翻了一遍 | L-010；YoutubeReader._waitCaptionTranslation、frontendReadCaptionTranslation |
| 整页翻译用免费的，中途切 AI 会不会扣费 | L-010；PageTranslate.approve、SubtitleTranslation.handle 的 expectedEngine |
| 字幕全文翻译用免费的，另一处切成 AI 后下一批会不会扣费 | L-010；YoutubeReader._translate 每轮的 engine、同一个 expectedEngine |
| 视频中间没字幕，自动预译等到开口才翻；翻全文又从头开始 | L-010；YoutubeReader._autoTranslate 的播放时间，_translate 的候选与顺序 |
| 关掉自动翻译还在发下一批 | L-010；`setPrefs` 停自动字幕，`subtitleTranslate` 复核全局开关。[开关回归](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-关掉自动翻译后停下未发请求) |
| 等缓存时换掉 AI 服务，怎么还发出旧请求 | L-010；`SubtitleTranslation.handle` 对仍需发出的自动或模型请求，在查完缓存后复查。[发出前检查](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-等缓存时换掉-ai-不再发旧请求) |
| 词卡里一半还在翻，另一个入口换了翻译服务 | L-010；prepareParallelSentence 每批传相同 expectedEngine |
| 小数点后只翻了半句、千位逗号把原句拆开 | L-010；study-data.studySentenceEnds / isStudyNumberSeparator，悬停与词卡长句共用 |
| 遇到 Dr. / U.S. 就只翻半句，右引号跑到下一句 | L-010；`studySentenceEnds` 共用句界，避开英语常见缩写内的点，句末标点带右引号。[断句回归](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-英文称谓和缩写不再截断原句) |
| 只看译文时想点原段里的链接或按钮 | L-010；PageTranslate.render / paint |
| 同一页的法语按英语翻、俄语段落没排进翻译、同拼写串译文 | L-010；page-translate.js 的 pageLanguage、requestText |
| 划词翻译失败，卡片切了服务却还提示重新选词 | L-010；PageTranslate.openSelection 的重译与设置写回 |
| 网站换了语言，没换文字的段落还留着旧译文 | L-010；PageTranslate.toggle 监听 lang，按有效来源语言撤回 |
| 网页换了评论，旧译文还在原位置；挪段落后原文变空白 | L-010；PageTranslate.watchChanges、行下译文的原文校验 |
| 点了显示原文还在发请求，重新翻译时旧请求干扰转圈 | L-010；PageTranslate.requestText 逐段派发、translateNode 的 pending |
| 快速滚动时，上一屏的待译段落还抢在当前屏之前翻 | L-010；PageTranslate.drainPageQueue、视口交叉观察 |
| 长评论页新出译文，却反复改已译段落的显示属性 | L-010；`PageTranslate.paint(target)` 只更新当前段，切换显示方式时才更新整页。[动态段落](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-快滚时先翻眼前的段落) |
| 停了整页翻译再换服务，还是卡在原来那批 | L-010；`pageRunning` 只算本轮，旧回执不抢也不释放新位置。[队列重开](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-快滚时先翻眼前的段落) |
| 同一版再同步却被拒；新增桥模块要不要手工复制 | L-011；bridge_files.py、dev/sync-local.py |
| 选了新笔记位置，「系统状态」却仍说旧 Vault 正常或不可用 | L-011；study_health.health、study_settings.YomitanLibrary.save_status |
| 看 charges 只见一个意思；用另一个词形撤销「认识了」没用；熟悉单词不等于熟悉搭配 | L-012；study_senses.word_rows / word_status / mark_known |
| 学习词多了之后网页标色／字幕推荐不更新；没改也重新标色 | L-012；study_translator.write_frame、study-service.refreshWordStatus |
| 想用旧原句辨义，或对照同一个意思在两句话里的用法 | L-012；study_senses.practice_material、study-library.js |
| 想看同一个词义在另一篇文章或别的视频里怎么用 | L-012；practice_material 的素材优先、学习库用法对照 |
| 查词卡又没认出这个词，想练这句或找以前的原句 | L-012；study-stuck.js、libraryContextMiss 的 recallRecordId、学习库入口 |
| 想直接对照这个词在视频、文章里的旧原句，不想先做题 | L-012；study-focus.js「我的记录」、libraryList 的 word 范围 |
| 想用自己的旧原句练填空，但不想制卡；首页没有可练的题 | L-012；study_index.indexed_page 的 practice:cloze、study-library.js 的 sentencePrompts、study-card-kinds.js 的 blankStudyWord |
| 填空没对上，想看自己的填写、只重练那几句 | L-012；`pages/study-library.js:showSentencePractice` 的本轮重练队列。[填空重练](历史/2026-11-19-字幕与学习界面交接-11月.md#2026-11-19-填空可以只重练没对上的句子) |
| 网页记下一整句后想自己先猜意思；旧整句在首页练不到 | L-012；study-library.js 的 sentencePrompts、study_index.indexed_page 的 practice:translation |
| 词卡里明明存了整句中文，却不能练整句理解或中译英 | L-012；practice:translation 同时读有整句译文的查词笔记 |
| 同一句以前存了两种译法，或换了弯撇号、空格就被练两次 | L-012；study_index.translation_sentence_key、translationAlternates 和学习库的揭晓 |
| 想写下自己的中译再对照，或只重练刚才没想清的整句 | L-012；study-library.js 的 showSentencePractice、同一组的重练队列 |
| 想用自己存的中文提示练英文表达，不想制卡或调用批改 | L-012；同一组 `practice: 'translation'`，只翻转题面与揭晓 |
| 不开原网页，想先听自己存的录音再写整句 | L-012；study-library.js 的 sentencePrompts、showSentencePractice |
| 学习库第一页没有录音，后面才有，听写入口找不到 | L-012；study_index.indexed_page 的 practice:dictation |
| 存了十几句原声，练完却总回到前五句 | L-012；study-library.js 的 startSentencePractice 和 showSentencePractice |
| 听写知道没对，但看不出漏了什么；只想重听错的句子 | L-012；study-library.js 的 differingWords、showSentencePractice |
| 同来源原句第一页没有能练的句子，后面其实有 | L-012；study-library.js 的同来源填空分页 |
| 同一句在视频里出现两次，「一时没认出」却落到另一条 | L-012；study_senses.add_miss / recent_recall、学习库最近没认出 |
| 最近卡点想混合练，或一轮被同一个词义占满 | L-012；study-library.js 的 recall、study_senses.recall_round |
| 最近卡点练完总回到前五句，想继续下一组 | L-012；libraryList 的 recallTotal、practice:recall 与 exclude |
| 卡间隔已超过 21 天却一直在学；读题面拖慢自动同步 | L-012；study_senses.refresh_metrics、study_library_core.anki_call |

## 默认自动执行：不等用户提醒

日常记录与联动继承 Vault 根 `AGENTS.md` 的“2 项目记录”，全周期复盘见“5.1 全周期复盘与覆盖”。通过[仓库 AGENTS](../AGENTS.md)定位总规则和本项目主源；本页只维护场景索引、具体经验与已有覆盖点。

## 已有资产与逻辑定位

网页字幕来源从 `ext/js/study/web-video-site.js` 查起；共用翻译选项在 `ext/js/study/translation-engines.js`。词卡、笔记与 Anki 保存行为沿现行交接定位，不因“有一个按钮”就推断正式持久化链已通过。部署沿 `dev/sync-local.py`，不能绕过拒绝。旧 App/asbplayer 相关资料只作为沿革，不重新开发已放弃路线。

| 触发与入口 | 处理与状态位置 | 输出与身份 |
|---|---|---|
| YouTube timedtext 响应 → 动态 MAIN 脚本 | study-service.js 注册；youtube-caption-capture.js 发固定消息；reader 按视频/轨道保留最多 10 份内存正文 | _load → SubtitleSession；DOM captionSource / captionTrack 表示成功会话来源，不是持久缓存 |
| 网页视频字幕 → WebVideoSite.sources | B站按 bvid/p/cid 查来源；其他来源复用 TextTrack 或已发现的字幕 URL、fetchSubtitle 与 parseSubtitles | 共用阅读器、原文与时间；B站 p 属于来源身份，不按第一个 cid 猜选集 |
| 播放器替换视频元素 → _rebindVideo | 取 site.video，移除旧 timeupdate 后绑定新元素；现行检查周期 1500 ms | 沿用同一字幕会话，更新覆盖层与侧栏当前句 |

## L-001 B站多P：有字幕不等于当前选集正确

触发：修改站点字幕发现、选集、URL 解析或来源缓存。 正文：[L-001](记忆/L-001.md)。

## L-002 记笔记、选择制卡与真实同步是不同动作

笔记已写入，扩展本地记录没更新：在 `StudyJournal.save` 区分本机桥的 `vaultSaved` 和本地问答/关联。 正文：[L-002](记忆/L-002.md)。

## L-003 YouTube：HTTP 200、非空截取与实际用上是三件事

触发：修改 timedtext 获取、默认/手动选轨、截取缓存，或复现“播放器有字幕，学习栏却是空”。 正文：[L-003](记忆/L-003.md)。

## L-004 TED 选错语言：英语预取文件被有限窗口挤掉

触发：页面预取大量字幕、英语来源消失、自动载入库尔德语或未知语言。 正文：[L-004](记忆/L-004.md)。

## L-005 TED 广告后字幕不走：旧 video 仍连接不代表还在播放

触发：已载入字幕但覆盖层无行、侧栏无当前句；广告与正片使用不同 video，媒体 key 没变。 正文：[L-005](记忆/L-005.md)。

## L-006 网页视频继续学习：读回轨道、恢复入口和状态合并必须一起接上

适用：B站、课程页等已接入的 WebVideoSite 阅读器刷新或重新载入；YouTube 共用恢复位置与状态写入部分。 正文：[L-006](记忆/L-006.md)。

## L-007 视频已记词退回制卡：恢复原记录，而不是只带词和句子

字幕栏的「先听，再看原句」：用已保存的原句和秒数在当前英语轨唯一对回播放行；同一范围的多个义项只听一次，零个或多个匹配不选。 正文：[L-007](记忆/L-007.md)。

## L-008 换视频时旧字幕回来：最后一次await也要核视频身份

适用：改字幕载入、轨道保存或网页来源枚举。 正文：[L-008](记忆/L-008.md)。

## L-009 学习卡型只定义一次

改卡型名称、阶段、素材要求或默认子牌组，编辑 `local-bridge/study_cards.py`，再运行 `python3 -B dev/sync-local.py --manifest-only` 并提交生成物。 正文：[L-009](记忆/L-009.md)。

## L-010 视频外观与翻译服务不能互相写回

翻译服务的名称、菜单文案、紧凑状态及有效键从 `translation-engines.js` 找；Microsoft 仅在原来已选时出现。 正文：[L-010](记忆/L-010.md)。

## L-011 同步到日常使用的版本可以原样再跑一次

运行模块只认桥目录第一层的 `study_*.py` 和 `bridge_files.py`；安装、健康检查、清单和同步均按同一规则，不把测试子目录当成要装的模块。 正文：[L-011](记忆/L-011.md)。

## L-012 词形可以共用学习状态，同拼写不一定是同一个词

只在已保存记录明确给出词典原形时，共用该词的义项、网页标色和手动「认识了」；不从拼写猜。 正文：[L-012](记忆/L-012.md)。

## 条目正文与历史

条目正文在 [记忆/](记忆/) 子页，一条一页；主页只留索引与一两句摘要（Vault 总规则 §2.2，主页 ≤ 35 KB）。旧的接手与覆盖记录见 [历史](历史/2026-11-11-项目记忆-接手与覆盖记录.md)。
