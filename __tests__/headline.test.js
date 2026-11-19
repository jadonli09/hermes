import { cardDescription } from '../story/headline.js';

const ev = (description, over = {}) => ({ club_name: 'msj.vsa', event_date: '11/19/2026', event_time: 'Lunch', location: 'P6', description, ...over });

describe('cardDescription', () => {
  test.each([
    ['MSJ VSA is hosting a pho eating competition during lunch on November 19 in P6, with the first 10 sign-ups competing for a prize.', {},
      'Pho eating competition, with the first 10 sign-ups competing for a prize.'],
    ["MSJ Leo Club's November general meeting will be held in room E1a during lunch on 11/19, featuring free cupcakes.", { club_name: 'msjleoclub', location: 'E1a' },
      'November general meeting, featuring free cupcakes.'],
    ['MSJ Best Buddies will make paper turkeys and enjoy hot cocoa in room N9 during lunch on Thursday 11/19.', { club_name: 'msjbestbuddies', location: 'N9' },
      'Make paper turkeys and enjoy hot cocoa.'],
    ['Class of 2029 is selling Taco Bell soft tacos at the BTQ during lunch, with chicken tacos for $4, cash only.', { club_name: 'msjhs2029', location: 'BTQ' },
      'Selling Taco Bell soft tacos, with chicken tacos for $4, cash only.'],
    ['Medcorps is hosting an intro meeting during lunch in P10 to introduce officers.', { club_name: 'msjmedcorps', location: 'P10' },
      'Intro meeting to introduce officers.'],
    ["MSJ STEM-PAC's intro meeting is this Thursday, 9/10, during lunch in C14 (Dr. Siesel's room), with free donuts provided.", { club_name: 'msjstempac', event_date: '09/10/2026', location: 'C14' },
      'Intro meeting, with free donuts provided.']
  ])('drops what the card already shows: %s', (text, over, expected) => {
    expect(cardDescription(ev(text, over))).toBe(expected);
  });

  test('keeps a deadline date, which is the point of the sentence', () => {
    const text = 'MSJ Rocketry is accepting officer applications, with a deadline of September 20, 2026.';
    expect(cardDescription(ev(text, { club_name: 'msjrocketry', event_date: '09/20/2026' })))
      .toBe('Accepting officer applications, with a deadline of September 20, 2026.');
  });

  test('keeps other dates, rooms and times', () => {
    const text = 'Kahoot night after school on November 20 in P7.';
    expect(cardDescription(ev(text))).toBe(text);
  });

  test('does not leave a fragment when the location is only part of a phrase', () => {
    const text = "MSJ AI Club is meeting on 9/18 in B3, Kekre's room to learn about training models.";
    expect(cardDescription(ev(text, { club_name: 'msj_artificialintelligence', event_date: '09/18/2026', location: 'B3, Kekre' })))
      .toBe("Meeting in B3, Kekre's room to learn about training models.");
  });

  test('leaves an ordinary subject and a non-inviting verb alone', () => {
    expect(cardDescription(ev("Writer's Block editors offer edits every Tuesday."))).toBe("Writer's Block editors offer edits every Tuesday.");
    const meeting = 'AI Club Meeting #2 will involve training a model with the Titanic dataset.';
    expect(cardDescription(ev(meeting, { club_name: 'msj_artificialintelligence' }))).toBe(meeting);
  });

  test('falls back to the original when cleanup would leave almost nothing', () => {
    expect(cardDescription(ev('Meeting on November 19 in P6.'))).toBe('Meeting on November 19 in P6.');
    expect(cardDescription(ev(''))).toBe('');
  });
});
