import { COMMAND_DEF_MAP, PROTOCOL_COMMANDS, SPEAK_MAX_CHARS, speakText } from '@veetracer/shared';

describe('Speak to driver', () => {
  it('is offered for JT808 dashcams only', () => {
    expect(COMMAND_DEF_MAP.speak.critical).toBe(false);
    expect(PROTOCOL_COMMANDS.JT808.speak).toBeTruthy();
    expect(PROTOCOL_COMMANDS.GT06.speak).toBeUndefined();
  });

  it('keeps plain English text, never a raw #message, and cuts long text', () => {
    expect(speakText('  Please   wear your seat belt ')).toBe('Please wear your seat belt');
    expect(speakText('#8105:4')).toBe('8105:4');
    expect(speakText('##  slow down')).toBe('slow down');
    expect(speakText('வணக்கம் stop')).toBe('stop');
    expect(speakText('x'.repeat(300))).toHaveLength(SPEAK_MAX_CHARS);
    expect(speakText('   ')).toBe('');
  });
});
