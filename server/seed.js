// Sample content: the demo account's projects, written once when a database is
// created, and the starter project every new account receives.
const { generateId } = require('./ids');
const { nodeStatements } = require('./nodeRecords');
const hierarchy = require('./hierarchy');
const history = require('./history');
const { withTransaction } = require('./transaction');
const { brand } = require('../shared/branding.mjs');

// Creates a project from an outline whose ideas name their parent by key, with
// times given in minutes from now. In a migrated database the project also gets
// typed hierarchy connections and its first history version; the first schema
// migration seeds without them, and the later migrations add both to every map.
function createSeededMap(db, userId, spec, { migrated = true } = {}) {
  const now = new Date();
  const ts = (offsetMinutes = 0) => new Date(now.getTime() + offsetMinutes * 60000).toISOString();
  const mapId = spec.id || generateId('map');
  const nodeIdMap = {};

  return withTransaction(db, () => {
    db.prepare(`
      INSERT INTO maps (id, user_id, title, description, root_node_id, last_edited_node_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)
    `).run(mapId, userId, spec.title, spec.description || '', ts(spec.createdOffset || -60), ts(spec.updatedOffset || 0));
    const insertNode = nodeStatements(db).insert;
    const insertEdge = db.prepare('INSERT INTO edges (id, map_id, source_node_id, target_node_id, created_at) VALUES (?, ?, ?, ?, ?)');

    let rootNodeId = null;
    for (const n of spec.nodes) {
      const nId = generateId('node');
      nodeIdMap[n.key] = nId;
      if (n.is_root) rootNodeId = nId;
      const nodeTime = ts(n.offset || 0);
      insertNode({ id: nId, map_id: mapId, label: n.label, description: n.description || '',
        x: n.x, y: n.y, is_starred: n.is_starred ? 1 : 0, is_root: n.is_root ? 1 : 0,
        color: n.color || 'default', created_at: nodeTime, updated_at: nodeTime });
    }
    for (const n of spec.nodes) {
      if (n.parent && nodeIdMap[n.parent]) insertEdge.run(generateId('edge'), mapId, nodeIdMap[n.parent], nodeIdMap[n.key], ts(n.offset || 0));
    }
    const lastEditedId = nodeIdMap[spec.lastEditedKey] || rootNodeId;
    db.prepare('UPDATE maps SET root_node_id = ?, last_edited_node_id = ? WHERE id = ?').run(rootNodeId, lastEditedId, mapId);

    if (migrated) {
      hierarchy.migrateMap(db, mapId, rootNodeId);
      history.ensureBaseline(db, mapId);
    }
    return mapId;
  });
}

// The project a new account starts with. The root is selected, so its label and
// notes are what a new user meets first; the notes name the touch controls too,
// because phones have no keyboard shortcuts.
function starterProject(username) {
  return {
    title: `${username}'s First Mind Map`,
    description: 'An example to try things out in. Delete it whenever you like.',
    createdOffset: -5,
    updatedOffset: 0,
    nodes: [
      {
        key: 'root',
        label: 'Start here',
        description: 'This is the root of your map: every other idea branches off it.\n\n- **Add an idea** below the selected one with `Tab`, or beside it with `Enter`. On a phone, use **Add child** and **Sibling** at the bottom.\n- **Rename** the selected idea with `E`.\n- **Write notes** in Details, where you are reading this. Double-click an idea to open it, or select it on a phone and tap **Details**.\n\nChanges save on their own. \n\nThis project is only an example. When you no longer need it, open **Projects** at the top and delete it, or start your own there with **New project**.',
        x: 0,
        y: 0,
        is_root: 1,
        is_starred: 1,
        color: 'indigo',
        offset: -1
      },
      {
        key: 'n1',
        parent: 'root',
        label: 'Collect ideas',
        description: 'Add thoughts as they come and sort them later.\n\nTo find something again, open **Find projects, ideas and notes** at the top, or press `Ctrl+K` (`⌘K` on a Mac). It searches all your projects.',
        x: 330,
        y: -80,
        is_starred: 1,
        color: 'amber',
        offset: -3
      },
      {
        key: 'n2',
        parent: 'root',
        label: 'Tidy the map',
        description: 'Drag an idea to move it together with everything below it. **Layout** arranges the map for you.\n\nSwitch from **Mind map** to **Notes** at the top to read the same ideas as pages.',
        x: 330,
        y: 80,
        is_starred: 0,
        color: 'emerald',
        offset: -2
      }
    ],
    lastEditedKey: 'root'
  };
}

// Only touches the demo account's seeded maps — never other users' nodes that share a label
const DEMO_NODES_FILTER = "map_id IN (SELECT id FROM maps WHERE user_id = 'user_demo')";

// Matches samples that versions called Turbo stored, so these texts keep that name.
function upgradeDemoDescriptionsToMarkdown(db) {
  const sampleCheck = db
    .prepare(`SELECT description FROM nodes WHERE label = 'Turbo 2.0 Launch' AND ${DEMO_NODES_FILTER} LIMIT 1`)
    .get();
  if (
    sampleCheck &&
    sampleCheck.description &&
    (!sampleCheck.description.includes('###') ||
      sampleCheck.description.includes('$C^1$'))
  ) {
    const mdUpdates = [
      {
        label: 'Turbo 2.0 Launch',
        desc: `### 🚀 Launch Overview\nCentral launch coordination map for **Turbo Mind Mapping**.\n\n- **Target Latency**: \`< 16ms\` frame budget\n- **Edge Engine**: C¹-continuous hierarchical trunk bundling\n- **Platforms**: Desktop keyboard-first + Mobile touch\n\n> *"Speed of entry throughout the day, clarity of review at the end of the day."*`
      },
      {
        label: 'Voice-to-Note Quick Capture Idea',
        desc: `### 💡 Latest Idea Filed Today\nRecord a voice note, let Turbo transcribe it, and file the text under the last edited idea.\n\n#### Implementation Checklist\n- [x] Auto-attach to \`last_edited_node_id\`\n- [x] Support **Markdown** formatting in node details\n- [x] Voice transcription`
      },
      {
        label: 'Smart Edge Bundling',
        desc: `### 🌿 Multi-Stage Trunk Routing\nGroups outgoing edges by cardinal port (\`N\`, \`S\`, \`E\`, \`W\`) and 2D spatial proximity:\n\n1. **Dynamic 4-Sided Port Selection** based on aspect-weighted vector geometry\n2. **Shared Trunk Stems** extending toward cluster centroids\n3. **Zero Intra-Bundle Crossings** via perpendicular target sorting\n4. **Obstacle Deflection** around intermediate node bounding boxes`
      },
      {
        label: 'Ultra-Fast Canvas Engine',
        desc: `### ⚡ Hardware-Accelerated Viewport\nUses a single GPU-composited world layer:\n\n\`\`\`css\ntransform: translate3d(panX, panY, 0) scale(zoom);\n\`\`\`\n\n- **Default Drag**: Moves node + entire connected **subtree**\n- **Shift + Drag**: Moves only the **single node**\n- **Arrow Keys**: Navigate spatially across the mind map`
      }
    ];
    const stmt = db.prepare(`UPDATE nodes SET description = ? WHERE label = ? AND ${DEMO_NODES_FILTER}`);
    for (const item of mdUpdates) {
      stmt.run(item.desc, item.label);
    }
  }
}

const DEMO_USER_ID = 'user_demo';
const DEMO_MAP_IDS = ['map_product_launch', 'map_daily_inbox', 'map_edge_showcase'];

// The demo account's password is public, so it exists and works only where the
// operator asked for it.
const demoEnabled = (env = process.env) => ['1', 'true'].includes(env.TURBO_SEED_DEMO);

// Whether the demo account has content besides the unchanged samples. Earlier
// versions created the account by default and some people work in it, so then
// demo/demo keeps working until they change the password.
function demoHoldsWork(db) {
  return Boolean(db.prepare(`SELECT 1 FROM maps m JOIN users u ON u.id = m.user_id WHERE u.username = 'demo' AND
    (m.id NOT IN (${DEMO_MAP_IDS.map(() => '?').join(', ')}) OR m.revision > 1 OR EXISTS (SELECT 1 FROM assets a WHERE a.map_id = m.id)) LIMIT 1`).get(...DEMO_MAP_IDS));
}

// Runs inside the first schema migration, before hierarchy and history exist.
function seedDemoUserAndMaps(db, hashPasswordSync) {
  const now = new Date();
  const ts = (offsetMinutes = 0) => new Date(now.getTime() + offsetMinutes * 60000).toISOString();

  const seed = (spec) => createSeededMap(db, DEMO_USER_ID, spec, { migrated: false });
  db.prepare(`
    INSERT INTO users (id, username, password_hash, created_at)
    VALUES (?, ?, ?, ?)
  `).run(DEMO_USER_ID, 'demo', hashPasswordSync('demo'), ts(-1440));

  // Map 1: Product Architecture & Launch Roadmap
  seed({
    id: DEMO_MAP_IDS[0],
    title: `${brand.name} 2.0 Launch & Architecture`,
    description: 'Core engineering milestones, ultra-fast UI optimization, and go-to-market strategy.',
    createdOffset: -720,
    updatedOffset: -2,
    nodes: [
      {
        key: 'root',
        label: `${brand.name} 2.0 Launch`,
        description: `Central launch coordination map for ${brand.name} Mind Mapping. Goal: Sub-16ms input latency, smart edge bundling, and seamless desktop + mobile capture workflow.`,
        x: 0,
        y: 0,
        is_root: 1,
        is_starred: 1,
        color: 'indigo',
        offset: -700
      },
      // East Cluster: Core Engine & Speed
      {
        key: 'engine',
        parent: 'root',
        label: 'Ultra-Fast Canvas Engine',
        description: 'Hardware-accelerated 2D viewport with instant optimistic state mutations and debounced SQLite persistence.',
        x: 340,
        y: -150,
        is_starred: 1,
        color: 'indigo',
        offset: -500
      },
      {
        key: 'routing',
        parent: 'engine',
        label: 'Smart Edge Bundling',
        description: 'Multi-stage trunk routing algorithm: groups outgoing edges by spatial sector, creates shared metro-style trunk stems, and minimizes port crossings.',
        x: 680,
        y: -250,
        is_starred: 1,
        color: 'emerald',
        offset: -420
      },
      {
        key: 'optimistic',
        parent: 'engine',
        label: 'Zero-Latency Entry',
        description: 'Press Tab to add a child idea and Enter to add a sibling. New ideas appear at once and save in the background.',
        x: 680,
        y: -150,
        is_starred: 0,
        color: 'default',
        offset: -380
      },
      {
        key: 'sqlite',
        parent: 'engine',
        label: 'SQLite WAL Persistence',
        description: 'Every node, edge, star state, and map metadata is stored relationally in SQLite with WAL mode enabled for high concurrency.',
        x: 680,
        y: -50,
        is_starred: 0,
        color: 'default',
        offset: -350
      },

      // East-South Cluster: Mobile & Cross-Device UX
      {
        key: 'mobile',
        parent: 'root',
        label: 'Desktop & Mobile UX',
        description: 'Responsive touch gestures (pinch-to-zoom, single-finger pan, node drag) paired with mobile bottom-sheet detail drawer and quick-action dock.',
        x: 340,
        y: 140,
        is_starred: 0,
        color: 'sky',
        offset: -300
      },
      {
        key: 'touch',
        parent: 'mobile',
        label: 'Touch Pinch & Pan',
        description: 'Smooth multi-touch pinch zoom centered at pinch midpoint and inertia-free touch dragging on mobile screens.',
        x: 680,
        y: 80,
        is_starred: 0,
        color: 'default',
        offset: -260
      },
      {
        key: 'themes',
        parent: 'mobile',
        label: 'Dark & Light Themes',
        description: 'High-craft carbon obsidian dark theme and warm alabaster daylight theme with automatic contrast adaptation.',
        x: 680,
        y: 190,
        is_starred: 1,
        color: 'amber',
        offset: -210
      },

      // West-North Cluster: Daily Capture Workflow
      {
        key: 'workflow',
        parent: 'root',
        label: 'Rapid Capture Workflow',
        description: 'Designed for users who capture fleeting ideas throughout the day and review/reorganize them at the end of the day.',
        x: -360,
        y: -140,
        is_starred: 1,
        color: 'violet',
        offset: -180
      },
      {
        key: 'last_edited',
        parent: 'workflow',
        label: 'Jump to Last Edited Node',
        description: 'Press L on the map to return to the idea you edited last and carry on where you left off.',
        x: -700,
        y: -220,
        is_starred: 1,
        color: 'amber',
        offset: -90
      },
      {
        key: 'cmdk',
        parent: 'workflow',
        label: 'Find Anything',
        description: 'Open the search at the top, or press Ctrl+K (⌘K on a Mac), to find projects, ideas and notes in all your projects.',
        x: -700,
        y: -110,
        is_starred: 0,
        color: 'default',
        offset: -60
      },

      // West-South Cluster: End-of-Day Review & Triage
      {
        key: 'review',
        parent: 'root',
        label: 'End-of-Day Review & Triage',
        description: 'Fit the whole map in view, drag ideas into groups, and use Layout to arrange them.',
        x: -360,
        y: 140,
        is_starred: 0,
        color: 'rose',
        offset: -45
      },
      {
        key: 'minimap',
        parent: 'review',
        label: 'Interactive Overview Minimap',
        description: 'The map overview shows the whole map and the part you are looking at. Click it to move there.',
        x: -700,
        y: 90,
        is_starred: 0,
        color: 'default',
        offset: -20
      },
      {
        key: 'reorg',
        parent: 'review',
        label: 'Voice Notes',
        description: 'Use Add voice note in Details to record a thought and have it transcribed into the notes. It needs a transcription server, chosen in Settings and account under AI models.',
        x: -700,
        y: 200,
        is_starred: 1,
        color: 'emerald',
        offset: -2 // Most recently edited node!
      }
    ],
    lastEditedKey: 'reorg'
  });

  // Map 2: Daily Idea Inbox & Scratchpad
  seed({
    id: DEMO_MAP_IDS[1],
    title: 'Daily Idea Inbox & Notes',
    description: 'Quick thoughts, product sparks, book notes, and tasks captured throughout the day before evening reorganization.',
    createdOffset: -480,
    updatedOffset: -15,
    nodes: [
      {
        key: 'root',
        label: 'Today\'s Idea Inbox',
        description: 'Central inbox for rapid capture throughout the day. File new thoughts under Morning Sparks, Product Ideas, or Reading Notes, then drag to reorganize at 5pm.',
        x: 0,
        y: 0,
        is_root: 1,
        is_starred: 1,
        color: 'indigo',
        offset: -480
      },
      {
        key: 'sparks',
        parent: 'root',
        label: 'Morning Sparks',
        description: 'Quick thoughts from morning coffee and standup.',
        x: 320,
        y: -140,
        is_starred: 0,
        color: 'amber',
        offset: -300
      },
      {
        key: 'spark1',
        parent: 'sparks',
        label: 'Automate weekly changelog digest',
        description: 'Pull merged PR summaries every Friday at 4pm and group by customer impact.',
        x: 640,
        y: -200,
        is_starred: 1,
        color: 'emerald',
        offset: -240
      },
      {
        key: 'spark2',
        parent: 'sparks',
        label: 'Sub-millisecond local fuzzy search',
        description: 'Index node labels and descriptions in memory for instant filtering as user types.',
        x: 640,
        y: -90,
        is_starred: 0,
        color: 'default',
        offset: -190
      },
      {
        key: 'reading',
        parent: 'root',
        label: 'Design & Architecture Notes',
        description: 'Takeaways from articles and papers read this week.',
        x: 320,
        y: 120,
        is_starred: 0,
        color: 'sky',
        offset: -150
      },
      {
        key: 'read1',
        parent: 'reading',
        label: 'Hierarchical Edge Bundling (Holten)',
        description: 'Bundling adjacent edges along shared B-spline or metro trunk stems dramatically reduces visual clutter in dense graphs.',
        x: 640,
        y: 70,
        is_starred: 1,
        color: 'indigo',
        offset: -95
      },
      {
        key: 'read2',
        parent: 'reading',
        label: 'Local-First Software Principles',
        description: 'UI should never spin waiting for a server roundtrip on basic edits; mutate optimistically and sync in the background.',
        x: 640,
        y: 175,
        is_starred: 0,
        color: 'default',
        offset: -50
      },
      {
        key: 'evening',
        parent: 'root',
        label: 'Action Items for Tomorrow',
        description: 'Prioritized items distilled during end-of-day map review.',
        x: -340,
        y: 0,
        is_starred: 1,
        color: 'rose',
        offset: -30
      },
      {
        key: 'todo1',
        parent: 'evening',
        label: 'Finalize Q4 Engineering Hiring Plan',
        description: 'Review candidate pipeline for Systems & Frontend Infrastructure roles before Thursday sync.',
        x: -670,
        y: -60,
        is_starred: 1,
        color: 'amber',
        offset: -15
      },
      {
        key: 'todo2',
        parent: 'evening',
        label: 'Benchmark 500-node map zoom performance',
        description: 'Verify 60fps pan/zoom and instant edge bundling recalculation on mobile Safari and desktop Chrome.',
        x: -670,
        y: 60,
        is_starred: 0,
        color: 'default',
        offset: -20
      }
    ],
    lastEditedKey: 'todo1'
  });

  // Map 3: System Architecture & Edge Routing Showcase
  seed({
    id: DEMO_MAP_IDS[2],
    title: 'Cloud Platform Topology',
    description: 'Multi-directional spatial clusters demonstrating smart 4-sided port selection and shared trunk edge bundling.',
    createdOffset: -900,
    updatedOffset: -120,
    nodes: [
      {
        key: 'root',
        label: 'API Gateway Core',
        description: 'Central ingress & routing layer connecting North/South/East/West service clusters. Drag any cluster around to see edges dynamically re-bundle!',
        x: 0,
        y: 0,
        is_root: 1,
        is_starred: 1,
        color: 'indigo',
        offset: -900
      },
      // East Cluster
      {
        key: 'e1',
        parent: 'root',
        label: 'Auth & Session Service',
        description: 'Handles username/password authentication, session tokens, and DB-driven signup controls.',
        x: 380,
        y: -120,
        is_starred: 1,
        color: 'emerald',
        offset: -600
      },
      {
        key: 'e2',
        parent: 'root',
        label: 'Graph Sync Worker',
        description: 'Persists node coordinates, labels, descriptions, and edge topology into SQLite.',
        x: 380,
        y: 0,
        is_starred: 0,
        color: 'emerald',
        offset: -580
      },
      {
        key: 'e3',
        parent: 'root',
        label: 'Realtime Event Bus',
        description: 'Dispatches low-latency state updates across connected clients.',
        x: 380,
        y: 120,
        is_starred: 0,
        color: 'emerald',
        offset: -550
      },
      // West Cluster
      {
        key: 'w1',
        parent: 'root',
        label: 'Desktop Web Client',
        description: 'Keyboard-driven mind map with search in all projects.',
        x: -380,
        y: -90,
        is_starred: 0,
        color: 'sky',
        offset: -500
      },
      {
        key: 'w2',
        parent: 'root',
        label: 'Mobile Touch Client',
        description: 'Pinch-to-zoom viewport with bottom action dock and slide-up detail sheet.',
        x: -380,
        y: 90,
        is_starred: 1,
        color: 'sky',
        offset: -450
      },
      // North Cluster
      {
        key: 'n1',
        parent: 'root',
        label: 'Metrics & Telemetry',
        description: 'Tracks p99 frame times and SQLite query latency.',
        x: -130,
        y: -260,
        is_starred: 0,
        color: 'amber',
        offset: -400
      },
      {
        key: 'n2',
        parent: 'root',
        label: 'Alerting & SLO Monitor',
        description: 'Automated anomaly detection on API error rates.',
        x: 130,
        y: -260,
        is_starred: 0,
        color: 'amber',
        offset: -350
      },
      // South Cluster
      {
        key: 's1',
        parent: 'root',
        label: 'Primary SQLite DB (WAL)',
        description: 'Single-file relational storage for users, settings, maps, nodes, and edges.',
        x: -130,
        y: 260,
        is_starred: 1,
        color: 'violet',
        offset: -300
      },
      {
        key: 's2',
        parent: 'root',
        label: 'Snapshot Backup Store',
        description: 'Incremental point-in-time snapshots of mind map graphs.',
        x: 130,
        y: 260,
        is_starred: 0,
        color: 'violet',
        offset: -120
      }
    ],
    lastEditedKey: 's2'
  });
}


module.exports = { DEMO_USER_ID, demoEnabled, demoHoldsWork, createSeededMap, starterProject, seedDemoUserAndMaps, upgradeDemoDescriptionsToMarkdown };
