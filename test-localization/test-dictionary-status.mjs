import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {prepareBundledDictionary} from '../ext/js/pages/common/bundled-dictionary.js';
test('renamed profiles get a visible upgrade entry instead of silent skip, without automatic mutation',async()=>{
 const dom=new JSDOM('<body></body>');globalThis.document=dom.window.document;
 let writes=0;
 globalThis.chrome={storage:{local:{get:async()=>({}),set:async()=>{writes++;}}}};
 const controller={getOptionsFull:async()=>({profileCurrent:0,profiles:[{name:'My English',options:{dictionaries:[]}}]}),application:{api:{getDictionaryInfo:async()=>[]}}};
 await prepareBundledDictionary(controller);
 const panel=document.querySelector('.study-dictionary-status');assert.ok(panel,'upgrade status is not silently skipped');
 assert.match(panel.textContent,/未安装/);assert.match(panel.textContent,/升级/);assert.equal(writes,0);
});
test('success marker does not conceal a disabled or deleted dictionary, preserves choices',async()=>{
 const dom=new JSDOM('<body></body>');globalThis.document=dom.window.document;
 let writes=0;
 globalThis.chrome={storage:{local:{get:async()=>({personalStudyDictionaryRichReadyV1:true,studyWiktionaryReadyV1:true}),set:async()=>{writes++;}}}};
 const controller={getOptionsFull:async()=>({profileCurrent:0,profiles:[{name:'英语学习',options:{dictionaries:[{name:'ECDICT 英语学习词典',enabled:false}]}}]}),application:{api:{getDictionaryInfo:async()=>[{title:'ECDICT 英语学习词典',importSuccess:true}]}}};
 await prepareBundledDictionary(controller);
 assert.match(document.body.textContent,/已安装.*未启用/);assert.equal(writes,0);
});
test('known duplicate is reported and reconciled once without deleting data or touching custom choices',async()=>{
 const dom=new JSDOM('<body></body>');globalThis.document=dom.window.document;
 const full={profileCurrent:0,profiles:[{name:'英语学习',options:{dictionaries:[{name:'ECDICT 英语学习词典',enabled:true},{name:'ECDICT 英汉词典',enabled:true},{name:'Custom',enabled:true}]}}]};
 const info=[{title:'ECDICT 英语学习词典',importSuccess:true},{title:'ECDICT 英汉词典',revision:'ECDICT-2026-10-07',importSuccess:true}];
 globalThis.chrome={storage:{local:{get:async()=>({personalStudyDictionaryRichReadyV1:true,studyWiktionaryReadyV1:true}),set:async()=>{}}}};
 const controller={getOptionsFull:async()=>full,setAllSettings:async updated=>Object.assign(full,updated),application:{api:{getDictionaryInfo:async()=>info,triggerDatabaseUpdated:async()=>{}}}};
 await prepareBundledDictionary(controller);
 assert.equal(full.profiles[0].options.dictionaries[1].enabled,false);
 assert.equal(full.profiles[0].options.dictionaries[2].enabled,true);
 assert.match(document.body.textContent,/旧版.*停用/);
});

test('an incomplete entry links to management without offering another retry', async () => {
    const dom = new JSDOM('<body></body>');
    globalThis.document = dom.window.document;
    const options = {profileCurrent: 0, profiles: [{name: '英语学习', options: {dictionaries: []}}]};
    const info = [{title: 'ECDICT 英语学习词典', importSuccess: false}];
    globalThis.chrome = {storage: {local: {get: async () => ({}), set: async () => assert.fail('unexpected write')}}};
    await prepareBundledDictionary({
        getOptionsFull: async () => options,
        application: {api: {getDictionaryInfo: async () => info}},
    });
    const panel = document.querySelector('.study-dictionary-status');
    assert.equal(panel.querySelector('button').hidden, true);
    assert.equal(panel.querySelector('a').getAttribute('href'), '/settings.html#dictionaries');
    assert.match(panel.querySelector('p').textContent, /未完成.*词典管理/);
    assert.doesNotMatch(panel.textContent, /可以重试|。。/);
    assert.equal(info[0].importSuccess, false);
    dom.window.close();
});

test('first import shows phase progress, distinguishes a retry from partial data and preserves the entry', async () => {
    const {DictionaryWorker} = await import('../ext/js/dictionary/dictionary-worker.js');
    const dom = new JSDOM('<body></body>');
    globalThis.document = dom.window.document;
    const options = {profileCurrent: 0, profiles: [{name: '英语学习', options: {dictionaries: []}}]};
    const info = [];
    const progress = [];
    globalThis.chrome = {
        storage: {local: {get: async () => ({}), set: async () => assert.fail('unexpected marker')}},
        runtime: {getURL: (url) => url, getManifest: () => ({version: '1'})},
    };
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true, value: {locks: {request: async (_name, _options, fn) => fn({})}},
    });
    let attempts = 0;
    globalThis.fetch = async () => {
        if (++attempts === 1) { throw new Error('临时读取失败。'); }
        return new Response(new Uint8Array([1]));
    };
    const original = DictionaryWorker.prototype.importDictionary;
    const label = () => document.querySelector('.study-dictionary-status p').textContent;
    DictionaryWorker.prototype.importDictionary = async (_archive, _details, report) => {
        for (const nextStep of [true, true, true]) {
            report?.({nextStep, count: 2, index: 1});
            progress.push(label());
        }
        info.push({title: 'ECDICT 英语学习词典', importSuccess: false});
        throw new Error('中断。');
    };
    try {
        await prepareBundledDictionary({
            getOptionsFull: async () => options,
            application: {api: {getDictionaryInfo: async () => info}},
        });
        const button = document.querySelector('.study-dictionary-status button');
        assert.match(label(), /临时读取失败。可以重试/);
        assert.doesNotMatch(label(), /。。/);
        assert.equal(button.hidden, false);
        button.click();
        await new Promise((resolve) => setImmediate(resolve));
        assert.match(progress.join(' '), /50%/);
        assert.match(label(), /未完成.*词典管理/);
        assert.doesNotMatch(label(), /可以重试|。。/);
        assert.equal(button.hidden, true);
        assert.deepEqual(info, [{title: 'ECDICT 英语学习词典', importSuccess: false}]);
    } finally {
        DictionaryWorker.prototype.importDictionary = original;
        dom.window.close();
    }
});
