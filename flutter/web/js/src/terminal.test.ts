import { Message, TerminalResponse } from './message';
import { TerminalController } from './terminal';

function makeTerminal() {
  const sent: Message[] = [];
  const events: Record<string, unknown>[] = [];
  const terminal = new TerminalController({
    send: (message) => {
      sent.push(message);
    },
    events: { emit: (name, payload) => events.push({ ...payload, name }) },
  });
  return { terminal, sent, events };
}

test('terminal input and resize preserve protocol fields', () => {
  const { terminal, sent } = makeTerminal();
  terminal.open(0, 24, 80);
  terminal.input(0, 'printf "中文\\n"');
  terminal.resize(0, 40, 120);
  expect(sent.map((message) => message.terminal_action)).toEqual([
    expect.objectContaining({ open: { terminal_id: 0, rows: 24, cols: 80 } }),
    expect.objectContaining({ data: expect.objectContaining({ terminal_id: 0 }) }),
    expect.objectContaining({ resize: { terminal_id: 0, rows: 40, cols: 120 } }),
  ]);
  expect(new TextDecoder().decode(sent[1].terminal_action?.data?.data)).toBe(
    'printf "中文\\n"'
  );
});

test('output from a closed terminal is ignored and close is sent once', () => {
  const { terminal, sent, events } = makeTerminal();
  terminal.open(0, 24, 80);
  terminal.close(0);
  terminal.close(0);
  terminal.receive(
    TerminalResponse.fromPartial({ data: { terminal_id: 0, data: new TextEncoder().encode('x') } })
  );
  expect(events).toHaveLength(0);
  expect(sent.filter((message) => message.terminal_action?.close)).toHaveLength(1);
});

test('terminal response events are base64 data, opened metadata and closed exit code', async () => {
  const { terminal, events } = makeTerminal();
  terminal.open(0, 24, 80);
  terminal.receive(
    TerminalResponse.fromPartial({
      opened: {
        terminal_id: 0,
        success: true,
        message: 'ok',
        pid: 42,
        service_id: '',
        replay_terminal_output: false,
      },
    })
  );
  terminal.receive(
    TerminalResponse.fromPartial({
      data: { terminal_id: 0, data: new TextEncoder().encode('中文') },
    })
  );
  await Promise.resolve();
  terminal.receive(
    TerminalResponse.fromPartial({ closed: { terminal_id: 0, exit_code: 3 } })
  );
  expect(events[0]).toMatchObject({
    name: 'terminal_response',
    type: 'opened',
    terminal_id: '0',
    success: 'true',
  });
  expect(events[1]).toMatchObject({
    name: 'terminal_response',
    type: 'data',
    terminal_id: '0',
  });
  expect(events[1].data).toBe('5Lit5paH');
  expect(events[2]).toMatchObject({ type: 'closed', exit_code: '3' });
});

test('invalid terminal sizes and ids are rejected before allocating protocol messages', () => {
  const { terminal, sent } = makeTerminal();
  expect(() => terminal.open(-1, 24, 80)).toThrow('invalid terminal id');
  expect(() => terminal.open(0, 0, 80)).toThrow('invalid terminal size');
  expect(() => terminal.open(0, 24, 0)).toThrow('invalid terminal size');
  expect(() => terminal.open(0, 24.5, 80)).toThrow('invalid terminal size');
  expect(sent).toHaveLength(0);
});
