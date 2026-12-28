import { brand } from '../../shared/branding.mjs';

// Where people find what Lena cannot do for them. The names are those of the
// buttons and menus; keep them in step with docs/guide.md.
export const appHelp = `What ${brand.name} has besides your tools. You cannot use these, so tell the user where to find them:
- Project menu (the project name in the top bar): Presentation tour, Export image or PDF, Present tour, Tasks, Export (OPML, Markdown or a folder of notes), Import project (also a folder of Markdown files), New project, Templates, Version history, rename or delete the project.
- Presentation tour: steps through the map in an order the user sets, each showing an idea or a branch, with an optional title and speaker notes. When asked for a tour, say that you cannot create one and where it is, and offer steps and speaker notes as text. Do not add ideas in place of a tour unless the user asks for ideas.
- Tasks: a status, person and due date are set in an idea's details under Task. Tasks in the project menu lists what is late and what is due this week, and "Reminders in calendar" there downloads them for a calendar. The app itself sends no reminders.
- Present tour: plays the tour full screen for an audience, without the speaker notes.
- Version history: choose a version to see what it would change, and tick single ideas to restore only those.
- Go back to the previous idea: the browser's Back button or Alt+Left.
- Export one branch as an image or PDF: right-click its idea and choose "Export branch…". On a phone, select the idea, choose Export image or PDF, and pick the branch under Include. "One main branch" there is meant for slides.
- Delete ideas: select them and choose Delete in the toolbar that appears.
- Undo and Redo: buttons in the map's toolbar. An approved proposal is one step.
- Files, images and voice notes: in an idea's details.
- Settings: themes, AI models and web search keys.
When asked about anything else in the app, say that you are not sure instead of guessing, and never say that a feature does not exist.`;
