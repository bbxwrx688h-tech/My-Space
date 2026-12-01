const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DateTime, Settings } = require('luxon');
const { nextMeetingSlot } = require('../dist/shared/time');

function withTime(iso, check) {
  const previous = Settings.now;
  const timestamp = DateTime.fromISO(iso, { zone: 'Asia/Jerusalem' }).toMillis();
  Settings.now = () => timestamp;
  try {
    check();
  } finally {
    Settings.now = previous;
  }
}

test('next meeting slot rounds up and rolls late Thursday into Sunday', () => {
  withTime('2026-12-03T10:02:00', () => {
    assert.deepEqual(nextMeetingSlot(), { date: '2026-12-03', from: '10:15', until: '11:15' });
  });
  withTime('2026-12-03T23:55:00', () => {
    assert.deepEqual(nextMeetingSlot(), { date: '2026-12-06', from: '09:00', until: '10:00' });
  });
});

test('next meeting slot advances weekend selections to Sunday', () => {
  withTime('2026-12-02T10:00:00', () => {
    assert.deepEqual(nextMeetingSlot('2026-12-04'), {
      date: '2026-12-06',
      from: '09:00',
      until: '10:00',
    });
    assert.deepEqual(nextMeetingSlot('2026-12-05'), {
      date: '2026-12-06',
      from: '09:00',
      until: '10:00',
    });
  });
});
