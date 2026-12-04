import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { isCopiedRecord } from '../src/copiedHistory.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import type { AgentState } from '../src/types.js';
import {
  messagingStatus,
  noteWorkAnswered,
  noteWorkGiven,
  openWork,
  REPORT_WINDOW_MS,
  seedWorkFrom,
  setWorkLeads,
  WORK_OPEN_MAX_MS,
} from '../src/workFrom.js';

const BOSS = 'local_14c97969-a5fa-4fe5-91a5-562e44cae3ef';
const prompt = (name: string, from: string) =>
  `Another Claude session sent a message:\n<cross-session-message from="${from}" from-name="${name}">\nplease design the slide\n</cross-session-message>`;
const reply = (to: string) => [
  { type: 'tool_use', name: 'SendMessage', input: { to, message: 'done', summary: 'done' } },
];

describe('work handed between sessions', () => {
  it('opens on a message from another session and closes when the turn that answered it ends', () => {
    const agent = { turnActive: true } as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
    noteWorkGiven(agent, prompt('Boss', BOSS), claudeProvider);
    expect(openWork(agent)).toEqual(['Boss']);
    noteWorkAnswered(agent, reply('local_someone-else'), claudeProvider);
    expect(openWork(agent)).toEqual(['Boss']); // a message to someone else answers nothing
    noteWorkAnswered(agent, reply(BOSS), claudeProvider); // "got it": still working
    expect(openWork(agent)).toEqual(['Boss']);
    agent.turnActive = false;
    expect(openWork(agent, Date.now(), true)).toEqual(['Boss']); // background jobs still run
    expect(openWork(agent)).toEqual([]); // the turn is over: done
  });

  it('review loop: answers never make the giver look like it reports back', () => {
    // Designer: Boss hands work, Designer says "got it" and "done", Boss asks a fix.
    const designer = { turnActive: true } as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
    noteWorkGiven(designer, prompt('Boss', BOSS), claudeProvider);
    noteWorkAnswered(designer, reply(BOSS), claudeProvider); // "got it"
    designer.turnActive = false;
    expect(openWork(designer)).toEqual([]); // that turn ended
    designer.turnActive = true;
    noteWorkAnswered(designer, reply(BOSS), claudeProvider); // "done", a turn later
    expect(designer.sentTo?.has(BOSS) ?? false).toBe(false); // an answer, not a hand-out
    noteWorkGiven(designer, prompt('Boss', BOSS), claudeProvider); // the fix: new work
    expect(openWork(designer)).toEqual(['Boss']);
  });

  it("a giver's follow-up to an answered exchange ends with its turn, reply or not", () => {
    // Engineer reports "done"; Boss answers "checked, it passes"; Engineer says nothing.
    const eng = { turnActive: true } as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
    noteWorkGiven(eng, prompt('Boss', BOSS), claudeProvider, 1000);
    noteWorkAnswered(eng, reply(BOSS), claudeProvider, 2000); // "done", same turn
    noteWorkGiven(eng, prompt('Boss', BOSS), claudeProvider, 3000); // "passed", queued
    expect(openWork(eng, 3000)).toEqual(['Boss']); // its turn runs
    eng.turnActive = false;
    expect(openWork(eng, 4000)).toEqual([]); // ended without a reply: closed anyway
    // The same after the first turn closed, as long as the exchange is recent.
    eng.turnActive = true;
    noteWorkGiven(eng, prompt('Boss', BOSS), claudeProvider, 5000);
    eng.turnActive = false;
    expect(openWork(eng, 6000)).toEqual([]);
  });

  it('first contact stays open until answered (or 30 minutes), even if the turn ends', () => {
    const agent = { turnActive: true } as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
    noteWorkGiven(agent, prompt('Boss', BOSS), claudeProvider, 0);
    agent.turnActive = false;
    expect(openWork(agent, 1000)).toEqual(['Boss']);
    // Unanswered work let go by the timeout makes the next message first contact again.
    expect(openWork(agent, WORK_OPEN_MAX_MS + 1)).toEqual([]);
    agent.turnActive = true;
    noteWorkGiven(agent, prompt('Boss', BOSS), claudeProvider, WORK_OPEN_MAX_MS + 2);
    agent.turnActive = false;
    expect(openWork(agent, WORK_OPEN_MAX_MS + 3)).toEqual(['Boss']);
  });

  it("ignores the user's own prompts and other tools", () => {
    const agent = {} as Pick<AgentState, 'workFrom' | 'turnActive'>;
    noteWorkGiven(agent, 'make the slide prettier', claudeProvider);
    expect(openWork(agent)).toEqual([]);
    noteWorkGiven(agent, prompt('Boss', BOSS), claudeProvider);
    noteWorkAnswered(agent, [{ type: 'tool_use', name: 'Read', input: { to: BOSS } }], claudeProvider);
    expect(openWork(agent)).toEqual(['Boss']);
  });

  it("a report back from someone this agent sent work to isn't new work", () => {
    const boss = {} as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
    const ENG = 'local_eng';
    const t0 = 1_000_000;
    noteWorkAnswered(boss, reply(ENG), claudeProvider, t0); // Boss hands Engineer a job
    noteWorkGiven(boss, prompt('Engineer', ENG), claudeProvider, t0 + 1000); // "got it"
    noteWorkGiven(boss, prompt('Engineer', ENG), claudeProvider, t0 + 600_000); // "done"
    expect(openWork(boss, t0 + 600_000)).toEqual([]);
    // Long after the hand-out, a message from Engineer is a new ask.
    noteWorkGiven(boss, prompt('Engineer', ENG), claudeProvider, t0 + REPORT_WINDOW_MS + 1);
    expect(openWork(boss, t0 + REPORT_WINDOW_MS + 2)).toEqual(['Engineer']);
  });

  it("the desktop app's send_message tool counts like SendMessage", () => {
    const boss = {} as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
    const T22 = 'local_6ebe783f';
    const send = [
      {
        type: 'tool_use',
        name: 'mcp__ccd_session_mgmt__send_message',
        input: { session_id: T22, message: 'do it' },
      },
    ];
    noteWorkAnswered(boss, send, claudeProvider);
    noteWorkGiven(boss, prompt('t22', T22), claudeProvider);
    expect(openWork(boss)).toEqual([]);
  });

  it('labels a message call with the name learnt from that session', () => {
    const agent = {} as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
    noteWorkGiven(agent, prompt('Boss', BOSS), claudeProvider);
    expect(messagingStatus('SendMessage', { to: BOSS }, claudeProvider)).toBe('Messaging Boss');
    expect(
      messagingStatus(
        'mcp__ccd_session_mgmt__send_message',
        { session_id: 'local_never-seen' },
        claudeProvider,
      ),
    ).toBe('Messaging another session');
    expect(messagingStatus('Read', { file_path: 'x' }, claudeProvider)).toBeUndefined();
  });

  it('a lead gives work and gets reports, however the messages went before', () => {
    setWorkLeads(
      (a) => (a as { lead?: boolean }).lead === true,
      (name) => name === 'Boss',
    );
    try {
      // Engineer's report reached Boss first (Boss's hand-out before the tail read).
      const boss = { lead: true } as unknown as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
      noteWorkGiven(boss, prompt('Engineer', 'local_eng'), claudeProvider);
      expect(openWork(boss)).toEqual([]);
      // Engineer had messaged Boss (so Boss would look like its report) - still work.
      const eng = {} as Pick<AgentState, 'workFrom' | 'sentTo' | 'turnActive'>;
      noteWorkAnswered(eng, reply(BOSS), claudeProvider);
      noteWorkGiven(eng, prompt('Boss', BOSS), claudeProvider);
      expect(openWork(eng)).toEqual(['Boss']);
    } finally {
      setWorkLeads(
        () => false,
        () => false,
      );
    }
  });

  it('lets unanswered work go after 30 minutes, but not while the agent works', () => {
    const agent = {} as Pick<AgentState, 'workFrom' | 'turnActive'>;
    noteWorkGiven(agent, prompt('Boss', BOSS), claudeProvider, 0);
    agent.turnActive = true;
    expect(openWork(agent, WORK_OPEN_MAX_MS + 1)).toEqual(['Boss']);
    agent.turnActive = false;
    expect(openWork(agent, WORK_OPEN_MAX_MS - 1)).toEqual(['Boss']);
    expect(openWork(agent, WORK_OPEN_MAX_MS + 1)).toEqual([]);
  });

  it('is read back from the transcript tail when watching starts', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-work-'));
    const file = path.join(dir, 's.jsonl');
    const lines = [
      { type: 'user', isMeta: true, message: { role: 'user', content: prompt('Boss', BOSS) } },
      { type: 'user', isMeta: true, message: { role: 'user', content: prompt('Analyst', 'local_a') } },
      { type: 'assistant', message: { content: reply('local_a') } },
    ];
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const agent = { jsonlFile: file } as AgentState;
    seedWorkFrom(agent, claudeProvider);
    expect(openWork(agent)).toEqual(['Boss']);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("ignores a fork's copy of its parent's history", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-work-'));
    const own = '3f78b8ba-55db-4209-82d5-d4f368c3669a';
    const parent = 'b3f293c4-8fbc-43ae-9a22-cb1714193eb7';
    const file = path.join(dir, `${own}.jsonl`);
    const message = (sessionId: string, name: string, from: string) =>
      JSON.stringify({ type: 'user', sessionId, message: { content: prompt(name, from) } });
    const title = JSON.stringify({ type: 'custom-title', sessionId: own });
    // Copied from the parent: a report the parent got, not work for the fork.
    const lines = [message(parent, 'Engineer', 'local_e'), title];
    fs.writeFileSync(file, lines.join('\n') + '\n');
    const agent = { jsonlFile: file } as AgentState;
    seedWorkFrom(agent, claudeProvider);
    expect(openWork(agent)).toEqual([]);
    // Work the fork itself is given still counts.
    fs.appendFileSync(file, message(own, 'Boss', BOSS) + '\n');
    seedWorkFrom(agent, claudeProvider);
    expect(openWork(agent)).toEqual(['Boss']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('isCopiedRecord', () => {
  const own = '3f78b8ba-55db-4209-82d5-d4f368c3669a';
  const file = path.join('projects', 'x', `${own}.jsonl`);
  it('marks records of another session in a session transcript', () => {
    expect(isCopiedRecord(file, { sessionId: 'b3f293c4-8fbc-43ae-9a22-cb1714193eb7' })).toBe(true);
    expect(isCopiedRecord(file, { sessionId: own })).toBe(false);
    expect(isCopiedRecord(file, { sessionId: own.toUpperCase() })).toBe(false);
    expect(isCopiedRecord(file, { type: 'file-history-snapshot' })).toBe(false); // no id: kept
  });
  it("leaves background agents' transcripts alone (they carry the lead's id)", () => {
    const sub = path.join('projects', 'x', own, 'subagents', 'agent-a1b2c3.jsonl');
    expect(isCopiedRecord(sub, { sessionId: 'b3f293c4-8fbc-43ae-9a22-cb1714193eb7' })).toBe(false);
    expect(isCopiedRecord(undefined, { sessionId: own })).toBe(false);
  });
});
