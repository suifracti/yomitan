// SPDX-License-Identifier: GPL-3.0-or-later
import {createServer} from 'node:http';
import {once} from 'node:events';

// Use the production AnkiConnect transport. Never send a probe to an occupied port.
export async function startAnki(key) {
    const notes = [];
    function handle(action, params) {
        switch (action) {
            case 'deckNames': return ['Study', 'Study::Meaning', 'Study::Context'];
            case 'modelNames': return ['Study'];
            case 'modelFieldNames': return ['Word', 'Sentence', 'Definition', 'Source', 'URL', 'Audio', 'Image'];
            case 'getActiveProfile': return 'Test';
            case 'addNote':
                notes.push(params.note);
                return 99 + notes.length;
            case 'findNotes':
                return notes.flatMap(({tags}, i) => tags.includes(params.query.replace(/^tag:/, '')) ? [100 + i] : []);
            case 'notesInfo':
                return params.notes.map((noteId) => {
                    const {fields, tags} = notes[noteId - 100];
                    return {noteId, tags, fields: Object.fromEntries(Object.entries(fields).map(([k, value]) => [k, {value}]))};
                });
            default: throw new Error('Unsupported test Anki operation ' + action);
        }
    }
    const server = createServer(async (request, response) => {
        if (request.method !== 'POST' || request.headers['x-study-test'] !== key) {
            response.writeHead(403).end();
            return;
        }
        try {
            const chunks = [];
            for await (const chunk of request) { chunks.push(chunk); }
            const {action, params, version} = JSON.parse(Buffer.concat(chunks).toString());
            if (version !== 6) { throw new Error('Expected AnkiConnect v6'); }
            response.end(JSON.stringify({result: handle(action, params), error: null}));
        } catch (error) {
            response.end(JSON.stringify({result: null, error: error.message}));
        }
    });
    server.listen(8766, '127.0.0.1');
    await once(server, 'listening');
    return {notes, close: () => new Promise((resolve) => server.close(resolve))};
}
