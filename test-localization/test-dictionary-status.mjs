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

test('switching the active profile during ECDICT import keeps the data without changing either profile', async () => {
    const {DictionaryWorker} = await import('../ext/js/dictionary/dictionary-worker.js');
    const dom = new JSDOM('<body></body>');
    globalThis.document = dom.window.document;
    const options = {profileCurrent: 0, profiles: [{name: '英语学习', options: {dictionaries: []}}]};
    const installed = [];
    const writes = [];
    globalThis.chrome = {
        storage: {local: {get: async () => ({}), set: async (value) => writes.push(value)}},
        runtime: {getURL: (url) => url, getManifest: () => ({version: '1'})},
    };
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true, value: {locks: {request: async (_name, _options, fn) => fn({})}},
    });
    globalThis.fetch = async () => new Response(new Uint8Array([1]));
    const original = DictionaryWorker.prototype.importDictionary;
    DictionaryWorker.prototype.importDictionary = async () => {
        options.profiles.push({name: 'Other', options: {dictionaries: []}});
        options.profileCurrent = 1;
        const result = {title: 'ECDICT 英语学习词典', importSuccess: true};
        installed.push(result);
        return {result, errors: []};
    };
    try {
        await prepareBundledDictionary({
            getOptionsFull: async () => structuredClone(options),
            setAllSettings: async (value) => writes.push(value),
            application: {api: {getDictionaryInfo: async () => installed}},
        });
        assert.match(document.body.textContent, /配置已切换/);
        assert.equal(installed.length, 1);
        assert.deepEqual(writes, []);
    } finally {
        DictionaryWorker.prototype.importDictionary = original;
        dom.window.close();
    }
});
