import { describe, expect, it } from 'vitest';

import { forUntrustedSocket } from '../src/officeExtras.js';

describe('forUntrustedSocket', () => {
  it('drops the work board', () => {
    expect(forUntrustedSocket({ type: 'boardLoaded', board: { tasks: [] } })).toBeNull();
  });

  it('strips what the operator is working on from agentStatus', () => {
    const message = {
      type: 'agentStatus',
      id: 3,
      status: 'active',
      title: 'Plan the launch',
      zone: 'LULC',
      workFrom: ['Boss'],
      messageFrom: 'Boss',
      stayAtDesk: true,
    };
    expect(forUntrustedSocket(message)).toEqual({
      type: 'agentStatus',
      id: 3,
      status: 'active',
      stayAtDesk: true,
    });
    // The broadcast itself is left whole for the sockets that may see it.
    expect(message.title).toBe('Plan the launch');
  });

  it('passes everything else through unchanged', () => {
    const message = { type: 'agentToolStart', id: 3, toolId: 't', status: 'Reading' };
    expect(forUntrustedSocket(message)).toBe(message);
  });
});
