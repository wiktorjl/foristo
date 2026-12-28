// The starter maps every account can use. Each outline is one idea with its
// children, holding any idea fields that differ from the defaults; positions
// are worked out when a map is made from it.
const todo = (label, priority = null, description = '') => ({ label, description, icon: 'task',
  task: { status: 'todo', priority, due_date: null, assignee: null } });

export const BUILT_IN_TEMPLATES = [
  {
    id: 'project-plan', group: 'Plan', name: 'Project plan',
    description: 'Goals, scope, milestones, people and risks of a project on one map.',
    outline: { label: 'Project plan', color: 'indigo', icon: 'goal',
      description: 'Describe the project in two sentences: what will exist when it is done, and who it is for.', children: [
        { label: 'Goals', color: 'emerald', icon: 'goal', description: 'What should be different afterwards? Two or three goals are enough.', children: [
          { label: 'Main goal', description: 'Write it so that anyone can tell whether it was reached.' },
          { label: 'How we measure it', description: 'A number, a date or something people can see.' }
        ] },
        { label: 'Scope', color: 'sky', description: 'Agree on this early. Most delays start as unclear scope.', children: [
          { label: 'Included' },
          { label: 'Not included', emphasis: 'subtle', description: 'Naming what you leave out prevents surprises later.' }
        ] },
        { label: 'Milestones', color: 'amber', description: 'Add the date you aim for to each milestone.', children: [
          todo('Plan agreed', 'high'),
          todo('First version ready'),
          todo('Feedback worked in'),
          todo('Finished and handed over')
        ] },
        { label: 'People', color: 'violet', children: [
          { label: 'Decides', description: 'One person who can say yes or no.' },
          { label: 'Does the work' },
          { label: 'Needs to be informed' }
        ] },
        { label: 'Risks', color: 'rose', icon: 'warning', description: 'For each risk, note how likely it is and what you would do.', children: [
          { label: 'What could delay us?', icon: 'question' },
          { label: 'What do we depend on?', icon: 'question' }
        ] },
        { label: 'Next steps', color: 'indigo', icon: 'task', children: [
          todo('Hold a kickoff meeting', 'high'),
          todo('Assign the first tasks')
        ] }
      ] }
  },
  {
    id: 'weekly-planning', group: 'Plan', name: 'Weekly planning',
    description: 'Choose what matters this week, spread it over the days and look back at the end.',
    outline: { label: 'My week', color: 'indigo', description: 'Start with the priorities, then place them on days. Leave some room for surprises.', children: [
      { label: 'Top priorities', color: 'rose', icon: 'goal', description: 'If only three things get done this week, which should they be?', children: [
        todo('Priority 1', 'high'),
        todo('Priority 2', 'high'),
        todo('Priority 3', 'medium')
      ] },
      { label: 'Days', color: 'sky', description: 'Drag ideas from one day to another as plans change.', children: [
        { label: 'Monday' }, { label: 'Tuesday' }, { label: 'Wednesday' }, { label: 'Thursday' }, { label: 'Friday' },
        { label: 'Weekend', emphasis: 'subtle' }
      ] },
      { label: 'Appointments', color: 'violet', children: [{ label: 'Fixed times and calls' }] },
      { label: 'If there is time', color: 'default', emphasis: 'subtle', children: [{ label: 'Small tasks' }, { label: 'Things to read' }] },
      { label: 'Look back on Friday', color: 'emerald', icon: 'question', children: [
        { label: 'What went well?' }, { label: 'What moves to next week?' }, { label: 'What will I do differently?' }
      ] }
    ] }
  },
  {
    id: 'kickoff-okrs', group: 'Plan', name: 'Goals and key results (OKRs)',
    description: 'Objectives for a quarter, with measurable results and the work behind them.',
    outline: { label: 'Goals this quarter', color: 'indigo', icon: 'goal', description: 'Two or three objectives. Check progress every two weeks.', children: [
      { label: 'Objective 1', color: 'emerald', icon: 'goal', description: 'A short sentence that says where you want to be and why it matters.', children: [
        { label: 'Key result: from … to …', description: 'A result you can measure, not a task. Write down the value today and the target.' },
        { label: 'Key result: from … to …' },
        { label: 'Initiatives', description: 'The work you expect to move the numbers.', children: [todo('First initiative')] }
      ] },
      { label: 'Objective 2', color: 'sky', icon: 'goal', children: [
        { label: 'Key result: from … to …' },
        { label: 'Key result: from … to …' },
        { label: 'Initiatives', children: [todo('First initiative')] }
      ] },
      { label: 'Not this quarter', color: 'default', emphasis: 'subtle', description: 'Good ideas you decided to leave for later.', children: [{ label: 'Postponed idea' }] },
      { label: 'Check-ins', color: 'amber', icon: 'task', children: [
        todo('Start: agree on the objectives', 'high'),
        todo('Halfway: adjust where needed'),
        todo('End: score and learn')
      ] }
    ] }
  },
  {
    id: 'travel-plan', group: 'Plan', name: 'Travel plan',
    description: 'Bookings, days, packing and budget for a trip.',
    outline: { label: 'Trip', color: 'indigo', description: 'Dates, destination and who is coming.', children: [
      { label: 'Before you book', color: 'rose', icon: 'warning', children: [
        todo('Passports and visas', 'high', 'Many countries want a passport that is valid for six more months.'),
        todo('Insurance'),
        todo('Vaccinations and medicine')
      ] },
      { label: 'Bookings', color: 'sky', description: 'Keep confirmation numbers in the notes, and attach the tickets under Files.', children: [
        todo('Getting there and back', 'high'),
        todo('Places to stay', 'high'),
        todo('Getting around')
      ] },
      { label: 'Days', color: 'emerald', children: [
        { label: 'Day 1: arrive', description: 'Plan little for the first day.' },
        { label: 'Day 2' },
        { label: 'Day 3' }
      ] },
      { label: 'Ideas', color: 'amber', icon: 'idea', children: [{ label: 'Sights' }, { label: 'Food to try' }, { label: 'If it rains' }] },
      { label: 'Packing', color: 'violet', description: '- [ ] Documents and cards\n- [ ] Chargers and adapters\n- [ ] Medicine\n- [ ] Clothes for the weather' },
      { label: 'Budget', color: 'default', description: '| What | Planned | Spent |\n| --- | --- | --- |\n| Travel | | |\n| Nights | | |\n| Food | | |' }
    ] }
  },
  {
    id: 'meeting-notes', group: 'Meet', name: 'Meeting notes',
    description: 'Agenda, discussion, decisions and action items in one place.',
    outline: { label: 'Meeting', color: 'indigo', description: '**Date:**\n**People:**\n**Purpose:** what should be decided or clear at the end?', children: [
      { label: 'Agenda', color: 'sky', description: 'Put the most important point first.', children: [
        { label: 'Point 1' }, { label: 'Point 2' }, { label: 'Any other business', emphasis: 'subtle' }
      ] },
      { label: 'Discussion', color: 'violet', description: 'Main arguments, not a word-for-word record.' },
      { label: 'Decisions', color: 'emerald', icon: 'goal', description: 'Write down what was decided, by whom and why.', children: [{ label: 'Decision 1' }] },
      { label: 'Action items', color: 'amber', icon: 'task', description: 'Each one needs a person and a date.', children: [
        todo('Send the notes to everyone', 'high'),
        todo('Action 2')
      ] },
      { label: 'Open questions', color: 'rose', icon: 'question', children: [{ label: 'Question for next time' }] }
    ] }
  },
  {
    id: 'retrospective', group: 'Meet', name: 'Problem review',
    description: 'Investigate a bug or incident, find its causes and agree on what to change.',
    outline: { label: 'What went wrong?', color: 'rose', icon: 'warning', description: 'Look for causes, not for someone to blame.', children: [
      { label: 'What happened', color: 'rose', children: [
        { label: 'What people noticed', description: 'What did they expect, and what did they see instead?' },
        { label: 'Who was affected, and for how long' },
        { label: 'Steps to reproduce', description: '1. \n2. \n3. ' }
      ] },
      { label: 'Timeline', color: 'sky', children: [{ label: 'It started' }, { label: 'It was noticed' }, { label: 'It was fixed' }] },
      { label: 'Possible causes', color: 'amber', icon: 'question', description: 'Test one at a time. Note how you checked it and what you saw.', children: [
        todo('Cause 1', null, '**How to check:**\n**Result:**'),
        todo('Cause 2'),
        { label: 'What changed recently?', icon: 'question' }
      ] },
      { label: 'Root cause', color: 'violet', icon: 'idea', description: 'Ask “why?” until the answer is something you can change.' },
      { label: 'What went well', color: 'emerald' },
      { label: 'What we will change', color: 'emerald', icon: 'task', children: [
        todo('Fix the cause', 'high'),
        todo('Notice it sooner next time')
      ] }
    ] }
  },
  {
    id: 'brainstorm', group: 'Think', name: 'Brainstorm',
    description: 'Collect many ideas first, then group them and choose.',
    outline: { label: 'How might we …?', color: 'indigo', icon: 'question', description: 'Put your question here. Collect first and judge later.', children: [
      { label: 'First ideas', color: 'amber', icon: 'idea', description: 'Press Enter for the next idea. Aim for twenty, including silly ones.', children: [
        { label: 'Idea 1' }, { label: 'Idea 2' }, { label: 'Idea 3' }
      ] },
      { label: 'New angles', color: 'violet', icon: 'question', children: [
        { label: 'What if money did not matter?' },
        { label: 'How would someone else solve it?' },
        { label: 'What is the opposite?' },
        { label: 'What could we leave out?' }
      ] },
      { label: 'Themes', color: 'sky', description: 'Drag ideas that belong together under one theme.', children: [{ label: 'Theme A' }, { label: 'Theme B' }] },
      { label: 'Favourites', color: 'emerald', icon: 'goal', description: 'Pick up to three, then decide on the smallest step to try each.', children: [todo('Try the first one')] }
    ] }
  },
  {
    id: 'swot', group: 'Think', name: 'SWOT analysis',
    description: 'Strengths, weaknesses, opportunities and threats, and what follows from them.',
    outline: { label: 'SWOT analysis', color: 'indigo', description: 'What are you looking at: a company, a product, a plan or yourself?', children: [
      { label: 'Strengths', color: 'emerald', description: 'Inside, helpful.', children: [{ label: 'What do we do well?', icon: 'question' }, { label: 'What do others value in us?', icon: 'question' }] },
      { label: 'Weaknesses', color: 'rose', description: 'Inside, harmful.', children: [{ label: 'What do we lack?', icon: 'question' }, { label: 'Where do others do better?', icon: 'question' }] },
      { label: 'Opportunities', color: 'sky', description: 'Outside, helpful.', children: [{ label: 'What is changing around us?', icon: 'question' }, { label: 'Which need is not met yet?', icon: 'question' }] },
      { label: 'Threats', color: 'amber', description: 'Outside, harmful.', children: [{ label: 'What could get in the way?', icon: 'question' }, { label: 'What are competitors doing?', icon: 'question' }] },
      { label: 'What follows', color: 'violet', icon: 'goal', description: 'The analysis is only useful if something comes out of it.', children: [
        todo('Use a strength for an opportunity'),
        todo('Protect a weakness from a threat')
      ] }
    ] }
  },
  {
    id: 'decision', group: 'Think', name: 'Decision',
    description: 'Compare options with their pros and cons, and record why you chose one.',
    outline: { label: 'What should we decide?', color: 'indigo', icon: 'question', description: 'Write the decision as a question. Until when does it have to be made?', children: [
      { label: 'What matters', color: 'violet', icon: 'goal', description: 'Agree on this before comparing options.', children: [{ label: 'Must have' }, { label: 'Nice to have', emphasis: 'subtle' }] },
      { label: 'Option A', color: 'sky', children: [
        { label: 'Pros', color: 'emerald', children: [{ label: 'Advantage' }] },
        { label: 'Cons', color: 'rose', children: [{ label: 'Disadvantage' }] },
        { label: 'Cost and effort' }
      ] },
      { label: 'Option B', color: 'amber', children: [
        { label: 'Pros', color: 'emerald', children: [{ label: 'Advantage' }] },
        { label: 'Cons', color: 'rose', children: [{ label: 'Disadvantage' }] },
        { label: 'Cost and effort' }
      ] },
      { label: 'Do nothing', color: 'default', emphasis: 'subtle', description: 'Always an option. What happens then?' },
      { label: 'Decision', color: 'emerald', emphasis: 'strong', description: '**We choose:**\n**Because:**\n**We will check again on:**', children: [todo('Tell everyone involved')] }
    ] }
  },
  {
    id: 'essay-outline', group: 'Learn', name: 'Essay or research outline',
    description: 'From the question to an argument with sources, ready to write up.',
    outline: { label: 'Working title', color: 'indigo', description: 'Topic, length and due date.', children: [
      { label: 'Question', color: 'violet', icon: 'question', description: 'One question the text answers. Narrow is better than broad.' },
      { label: 'Thesis', color: 'emerald', icon: 'goal', description: 'Your answer in one sentence. It may change while you work.' },
      { label: 'Introduction', color: 'sky', children: [{ label: 'Why it matters' }, { label: 'What the reader needs to know' }] },
      { label: 'Main part', color: 'sky', description: 'One point per section, each supported by evidence.', children: [
        { label: 'Point 1', children: [{ label: 'Evidence' }, { label: 'What it shows' }] },
        { label: 'Point 2', children: [{ label: 'Evidence' }, { label: 'What it shows' }] },
        { label: 'Counterargument', icon: 'warning', description: 'The strongest objection, and your reply.' }
      ] },
      { label: 'Conclusion', color: 'sky', children: [{ label: 'Answer to the question' }, { label: 'What remains open' }] },
      { label: 'Sources', color: 'amber', description: 'Add one idea per source: author, title, year, link and the pages you used.', children: [{ label: 'Source 1' }] },
      { label: 'To do', color: 'rose', icon: 'task', children: [
        todo('Find sources', 'high'), todo('Write a first draft'), todo('Revise and check sources')
      ] }
    ] }
  },
  {
    id: 'study-notes', group: 'Learn', name: 'Study notes',
    description: 'Learn a chapter or course: key ideas, terms, questions and review.',
    outline: { label: 'Subject', color: 'indigo', description: 'Chapter, course or book, and what you want to be able to do afterwards.', children: [
      { label: 'Key ideas', color: 'emerald', icon: 'idea', description: 'Explain each one in your own words, as if to a friend.', children: [
        { label: 'Idea 1', children: [{ label: 'Example' }] }, { label: 'Idea 2', children: [{ label: 'Example' }] }
      ] },
      { label: 'Terms', color: 'sky', children: [{ label: 'Term', description: 'Its meaning in one sentence.' }] },
      { label: 'Connections', color: 'violet', description: 'How does this fit with what you already know?' },
      { label: 'I do not understand yet', color: 'rose', icon: 'question', children: [{ label: 'Question to look up or ask' }] },
      { label: 'Test yourself', color: 'amber', icon: 'question', description: 'Write questions here and the answers in their notes. Answer from memory before you look.', children: [{ label: 'Question 1' }, { label: 'Question 2' }] },
      { label: 'Review', color: 'indigo', icon: 'task', description: 'Short reviews with growing gaps work better than one long one.', children: [
        todo('After one day'), todo('After one week'), todo('After one month')
      ] }
    ] }
  }
];
