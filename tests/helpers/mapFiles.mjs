import { PNG } from './transferApi.mjs';
import { zipFile } from './zipFile.mjs';

// Maps as other apps write them, made here: the element and property names follow
// files saved by Xmind, Xmind 8, FreeMind, Freeplane and MindManager.

const MANIFEST = '{"file-entries":{"content.json":{},"metadata.json":{}}}';
export const xmindFile = (sheets, files = {}, options) => zipFile({
  'content.json': typeof sheets === 'string' ? sheets : JSON.stringify(sheets),
  'metadata.json': '{"creator":{"name":"Vana","version":"24.10"}}',
  'content.xml': '<?xml version="1.0"?><xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" version="2.0"><sheet id="old"><topic id="old"><title>Warning: update Xmind to open this file</title></topic></sheet></xmap-content>',
  'manifest.json': MANIFEST, ...files
}, { name: 'Launch.xmind', ...options });

export const launchSheet = {
  id: 'sheet1', class: 'sheet', title: 'Launch',
  rootTopic: {
    id: 'root', class: 'topic', title: 'Product launch', structureClass: 'org.xmind.ui.map.unbalanced',
    children: {
      attached: [
        { id: 'research', title: 'Research', branch: 'folded', markers: [{ markerId: 'priority-1' }, { markerId: 'task-half' }, { markerId: 'flag-red' }], labels: ['market', 'q3'],
          notes: { plain: { content: 'Ask customers' }, realHTML: { content: '<div>Ask <strong>customers</strong></div><ul><li>Price</li><li>Need</li></ul>' } },
          style: { id: 's1', properties: { 'svg:fill': '#FFE9A8', 'shape-class': 'org.xmind.topicShape.diamond', 'border-line-width': '3pt', 'border-line-pattern': 'dash' } },
          children: { attached: [{ id: 'survey', title: 'Survey', href: 'https://example.com/survey' }, { id: 'talks', title: 'Interviews', href: 'xap:resources/notes.txt' }], callout: [{ id: 'call', title: 'Start early' }] } },
        { id: 'design', title: 'Design', image: { src: 'xap:resources/logo.png', width: 20 },
          extensions: [{ provider: 'org.xmind.ui.task', content: { status: 'done', 'end-date': '2026-03-04', assignee: 'Mia' } }] },
        { id: 'build', title: 'Build\nand test', markers: [{ markerId: 'star-red' }, { markerId: 'symbol-question' }], href: 'xmind:#survey' }
      ],
      detached: [{ id: 'float', title: 'Budget', position: { x: 300, y: 300 } }],
      summary: [{ id: 'sum', title: 'First quarter' }]
    },
    boundaries: [{ id: 'bound', range: '(0,1)', title: 'Discovery', style: { properties: { 'svg:fill': '#D5F5E3', 'line-color': '#10B981' } } }],
    summaries: [{ id: 'sumref', range: '(1,2)', topicId: 'sum' }]
  },
  relationships: [{ id: 'rel', end1Id: 'survey', end2Id: 'design', title: 'informs' }, { id: 'lost', end1Id: 'survey', end2Id: 'gone' }]
};
export const launchFiles = { 'resources/logo.png': PNG, 'resources/notes.txt': 'Call Ada first' };

export const xmind8File = () => zipFile({
  'META-INF/manifest.xml': '<?xml version="1.0"?><manifest xmlns="urn:xmind:xmap:xmlns:manifest:1.0"><file-entry full-path="content.xml" media-type="text/xml"/></manifest>',
  'content.xml': `<?xml version="1.0" encoding="UTF-8" standalone="no"?><xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:svg="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink" version="2.0">
    <sheet id="s1"><topic id="r"><title>Garden</title><children>
      <topics type="attached"><topic id="a" style-id="st1" branch="folded"><title>Beds</title><marker-refs><marker-ref marker-id="priority-2"/></marker-refs>
          <notes><html><xhtml:p>Dig <xhtml:span style-id="bold">deep</xhtml:span></xhtml:p><xhtml:p><xhtml:img xlink:href="x" src="xap:attachments/bed.png"/></xhtml:p></html><plain>Dig deep</plain></notes>
          <children><topics type="attached"><topic id="a1"><title>North</title></topic></topics></children></topic>
        <topic id="b" xlink:href="xap:attachments/plan.txt"><title>plan.txt</title><labels><label>shared</label></labels><xhtml:img src="xap:attachments/bed.png" svg:width="10"/></topic></topics>
      <topics type="detached"><topic id="f"><title>Compost</title></topic></topics>
      <topics type="summary"><topic id="z"><title>Spring</title></topic></topics></children>
      <boundaries><boundary id="bo" range="master"><title>All of it</title></boundary></boundaries>
      <summaries><summary id="su" range="(0,1)" topic-id="z"/></summaries></topic><title>Plan</title>
      <relationships><relationship id="re" end1="a1" end2="f"><title>feeds</title></relationship></relationships></sheet>
    <sheet id="s2"><topic id="r2"><title>Tools</title></topic><title>Shed</title></sheet></xmap-content>`,
  'styles.xml': `<xmap-styles xmlns="urn:xmind:xmap:xmlns:style:2.0" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:svg="http://www.w3.org/2000/svg"><styles>
    <style id="st1" type="topic"><topic-properties svg:fill="#123456" line-color="#ff0000" shape-class="org.xmind.topicShape.ellipserect"/></style>
    <style id="bold" type="text"><text-properties fo:font-weight="bold"/></style></styles></xmap-styles>`,
  'comments.xml': '<comments xmlns="urn:xmind:xmap:xmlns:comments:2.0"><comment author="Bo" object-id="a1" time="1709510400000"><content>Too wet?</content></comment></comments>',
  'attachments/bed.png': PNG, 'attachments/plan.txt': 'Plant in May'
}, { name: 'Garden.xmind' });

export const FREEMIND = `<map version="1.0.1">
<!-- To view this file, download free mind mapping software FreeMind from http://freemind.sourceforge.net -->
<node CREATED="1" ID="ID_1" MODIFIED="2" TEXT="Trip">
<node ID="ID_2" POSITION="right" TEXT="Pack &amp; go" FOLDED="true" COLOR="#990000" STYLE="bubble" BACKGROUND_COLOR="#ffff99"><icon BUILTIN="full-1"/><icon BUILTIN="button_ok"/><icon BUILTIN="ksmiletris"/><edge COLOR="#00cc33" STYLE="bezier" WIDTH="4"/><font BOLD="true" NAME="SansSerif" SIZE="14"/>
<node ID="ID_3" TEXT="Tent" LINK="https://example.com/tent"/><node ID="ID_4" TEXT="Map" LINK="file:/home/me/map.pdf"/></node>
<node ID="ID_5" POSITION="left" LINK="#ID_3"><richcontent TYPE="NODE"><html><head/><body><p>Camp <b>site</b></p></body></html></richcontent><richcontent TYPE="NOTE"><html><head/><body><p>Book <i>early</i></p><ul><li>Lake</li></ul></body></html></richcontent>
<arrowlink DESTINATION="ID_2" ENDARROW="Default" ID="Arrow_1" STARTARROW="None"/><cloud COLOR="#ccffcc"/></node>
<node ID="ID_6" POSITION="left" TEXT="Call Jo"><hook NAME="plugins/TimeManagementReminder.xml"><Parameters REMINDUSERAT="1767261600000"/></hook><attribute_layout NAME_WIDTH="50"/><attribute NAME="phone" VALUE="555"/></node>
</node></map>`;

export const FREEPLANE = `<map version="freeplane 1.11.5"><!--To view this file, download free mind mapping software Freeplane from https://www.freeplane.org -->
<bookmarks/><node TEXT="Course" LOCALIZED_STYLE_REF="AutomaticLayout.level.root" FOLDED="false" ID="ID_1">
<hook NAME="MapStyle"><properties fit_to_viewport="false"/><map_styles><stylenode LOCALIZED_TEXT="styles.root_node"><stylenode LOCALIZED_TEXT="styles.user-defined"><stylenode TEXT="Key" BACKGROUND_COLOR="#003366" COLOR="#ffffff" STYLE="oval"><edge COLOR="#ff8800" DASH="CLOSE_DOTS"/></stylenode></stylenode></stylenode></map_styles></hook>
<hook NAME="AutomaticEdgeColor" COUNTER="3" RULE="ON_BRANCH_CREATION"/>
<node TEXT="Lectures" POSITION="right" ID="ID_2" STYLE_REF="Key"><richcontent TYPE="DETAILS"><html><head/><body><p>Mondays</p></body></html></richcontent><richcontent TYPE="NOTE" CONTENT-TYPE="plain/markdown"><text>Bring **slides**</text></richcontent>
<node TEXT="One" ID="ID_3"><hook NAME="FirstGroupNode"/></node><node TEXT="Two" ID="ID_4"/><node TEXT="Basics" ID="ID_5"><hook NAME="SummaryNode"/></node></node>
<node TEXT="Lab" POSITION="right" ID="ID_6"><icon BUILTIN="emoji-1F9EA"/><hook NAME="FreeNode"/><arrowlink SHAPE="CUBIC_CURVE" COLOR="#000000" WIDTH="2" DESTINATION="ID_3" MIDDLE_LABEL="uses" STARTARROW="NONE" ENDARROW="DEFAULT"/></node>
<node TREE_ID="ID_4" POSITION="left"/><node TEXT="\\latex x^2" ID="ID_8" POSITION="left"/><node TEXT="Secret" ID="ID_9" ENCRYPTED_CONTENT="abc" POSITION="left"/>
</node></map>`;

const AP = 'xmlns:ap="http://schemas.mindjet.com/MindManager/Application/2003" xmlns:cor="http://schemas.mindjet.com/MindManager/Core/2003" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';
const topic = (id, text, inner = '', textInner = '') => `<ap:Topic OId="${id}">${inner}<ap:Text PlainText="${text}">${textInner}</ap:Text></ap:Topic>`;
export const mindManagerFile = () => zipFile({
  'Document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="no"?><ap:Map ${AP} OId="map=="><ap:OneTopic>${topic('r==', 'Quarter', `<ap:SubTopics>
    ${topic('a==', 'Hire', `<ap:Color FillColor="ffd5e8ff" LineColor="ff336699"/><ap:SubTopicShape SubTopicShape="urn:mindjet:Diamond"/>
      <ap:Task TaskPriority="urn:mindjet:Prio1" TaskPercentage="50" StartDate="2026-01-05T08:00:00" DeadlineDate="2026-02-06T17:00:00" Resources="Ann; Raj"/>
      <ap:NotesGroup><ap:NotesXhtmlData PreviewPlainText="Two people"><html xmlns="http://www.w3.org/1999/xhtml"><p>Two <strong>people</strong></p></html></ap:NotesXhtmlData></ap:NotesGroup>
      <ap:OneBoundary><ap:Boundary OId="b=="><ap:Color LineColor="ff10b981"/><ap:BoundaryShape BoundaryShape="urn:mindjet:RoundedRectangle"/></ap:Boundary></ap:OneBoundary>
      <ap:TopicViewGroup ViewIndex="0"><ap:Collapsed Collapsed="true"/></ap:TopicViewGroup><ap:SubTopics>${topic('a1==', 'Post ad', '<ap:Hyperlink Url="https://example.com/jobs" Title="Jobs"/>')}</ap:SubTopics>`, '<ap:Font Bold="true" Color="ff112233"/>')}
    ${topic('c==', 'Budget', `<ap:IconsGroup><ap:Icons><ap:Icon xsi:type="ap:StockIcon" IconType="urn:mindjet:QuestionMark"/><ap:Icon xsi:type="ap:StockIcon" IconType="urn:mindjet:ArrowUp"/></ap:Icons></ap:IconsGroup>
      <ap:TextLabels><ap:TextLabel TextLabelName="Finance"/></ap:TextLabels><ap:OneImage><ap:Image><ap:ImageData ImageType="urn:mindjet:PngImage"><cor:Uri xsi:nil="false">mmarch://bin/chart.bin</cor:Uri></ap:ImageData></ap:Image></ap:OneImage>
      <ap:AttachmentGroup><ap:AttachmentData AttachmentId="1" FileName="costs.txt"><cor:Uri>mmarch://bin/costs.bin</cor:Uri></ap:AttachmentData></ap:AttachmentGroup>`)}
    </ap:SubTopics><ap:FloatingTopics>${topic('f==', 'Parking lot')}</ap:FloatingTopics>`)}</ap:OneTopic>
    <ap:Relationships><ap:Relationship OId="q=="><ap:ConnectionGroup Index="0"><ap:Connection><ap:ObjectReference OIdRef="a1=="/></ap:Connection></ap:ConnectionGroup><ap:ConnectionGroup Index="1"><ap:Connection><ap:ObjectReference OIdRef="c=="/></ap:Connection></ap:ConnectionGroup>
      <ap:FloatingTopics>${topic('l==', 'costs')}</ap:FloatingTopics></ap:Relationship></ap:Relationships></ap:Map>`,
  'bin/chart.bin': PNG, 'bin/costs.bin': 'Salaries: 2'
}, { name: 'Quarter.mmap' });

export const textFile = (name, ...parts) => new File(parts, name);
