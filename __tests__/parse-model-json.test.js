import { parseModelJson } from '../ai-processor.js';
test('plain JSON parses',()=>expect(parseModelJson('{"a":1}')).toEqual({a:1}));
test('prose before a fenced block is skipped',()=>expect(parseModelJson('Looking at the schedule:\n```json\n{"events":[1]}\n```')).toEqual({events:[1]}));
test('prose around a bare object is skipped',()=>expect(parseModelJson('Looking at it, {"a":{"b":2}} is the answer.')).toEqual({a:{b:2}}));
test('no JSON still throws',()=>expect(()=>parseModelJson('Looking at nothing')).toThrow());
