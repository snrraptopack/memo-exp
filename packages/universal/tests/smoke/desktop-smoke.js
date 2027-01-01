/**
 * The desktop smoke checks of the counter, the todo list, the travel list, the phone fixture (a
 * page laid out around a phone's bars) and the two universal starters (`tasks`, `notes`), in Lynxtron's main process:
 * `lynxtron tests/smoke/desktop-smoke.js --app <name> --bundle <file> [--server <url>]`, run for
 * each app by `run.ts` (`bun run smoke`). `--server` names the app's running server, for an app
 * that has one.
 *
 * Each app's bundle is built with its checks (`<app>-probe.ts`), which its page runs when this
 * asks (`lynx/page.ts`). The app runs in a windowless window of the desktop host
 * (`desktop/app-host.js`), from an empty data folder of its own, so the checks never see, or change,
 * what a real run saved.
 */
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { app, clipboard, dialog, Menu, Notification } from '@lynx-js/lynxtron';
import { loadPlugins } from '../../apis/plugins/desktop.js';
import { DEFAULT_TITLE, hostApp, menuBarNow, readSavedValues } from '../../desktop/app-host.js';

const appName = argumentAfter('--app');
const bundle = argumentAfter('--bundle');
const server = argumentAfter('--server');

/** A picture the person picks in the phone fixture's check. */
const PICTURE = fileURLToPath(new URL('../fixtures/places/images/kyoto.jpg', import.meta.url));

/** The size of the text file they pick with it: longer than one piece of a file (`desktop/host-calls.js`). */
const LONG_TEXT = 500_000;

/** Each app's window, and what its checks must report. */
const APPS = {
  html: {
    width: 360,
    height: 640,
    expected: {
      results: {
        // As Chromium lays the same page out.
        boxes: {
          title: '10 10 300 30',
          para: '10 40 300 20',
          plain: '10 60 300 20',
          card: '10 80 300 66',
          sub: '23 93 274 20',
          p2: '23 113 274 20',
          row: '10 146 300 24',
          center: '10 170 300 60',
          stack: '10 230 300 46',
          s1: '10 230 300 20',
          s2: '10 256 300 20',
          list: '10 276 300 50',
          li1: '15 281 290 36',
          li2: '15 317 290 30',
          li4: '15 377 290 30',
          clip: '10 326 100 20',
          over: '10 390 300 40',
          abs: '16 394 288 32',
          limit: '10 430 200 8',
          tall: '10 438 300 21',
          thirds: '10 459 300 20',
          t1: '10 459 97 20',
        },
        rows: {
          shell: '0+30 30+70 100+20',
          named: '96+20 4+86',
          grows: '0+20 20+150',
          scrolls: '0+20 20+100',
          even: '0+30 30+30 60+60',
          halves: '0+120 0+120',
          low: '60+20 80+40',
          mid: '20+20 80+20',
          self: '0+20 100+20',
          is30: '0+20 20+30',
          least: '0+20 20+60 80+20',
          grown: '0+20 20+150 170+20',
          chat: '0+120',
        },
        isOneSize: true,
        empty: 'name , on false, kind b, sent nothing, changes 0',
        typed: 'name Ama, on false, kind b, sent nothing, changes 1',
        agreed: 'name Ama, on true, kind b, sent nothing, changes 1',
        sent: 'name Ama, on true, kind b, sent name=Ama&agree=on&size=s&kind=b&note=&by=button, changes 1',
        entered: 'name Kofi, on true, kind b, sent name=Kofi&agree=on&size=s&kind=b&note=&by=button, changes 2',
        kinds: [true, true, true],
        besideWords: [true, false],
        list: { opened: 1, options: 2, keepsTouches: true, closed: true },
        counted: 'You have 2 new notes.',
      },
      titles: [],
    },
  },
  web: {
    width: 360,
    height: 640,
    expected: {
      results: {
        light: '40 20',
        sized: '300 30',
        dot: '12 8',
        quoted: ['»!'],
        ring: ['40 40', '40 40'],
        grown: ['40 40', '50 50'],
        off: '18 18',
        on: '20 18',
        toggle: '40 24',
        dark: '60 20',
        saved: 'dark',
        slid: '20',
        opened: { box: '80 293 200 62', inside: '180 20', open: true },
        closed: false,
        wentBack: true,
        nothingToClose: false,
        low: '0 540 360 100',
        asked: true,
        state: 'later close:yes cancel close:yes | deleted 0, paused, theme dark, size 20',
      },
      titles: [],
    },
  },
  counter: {
    width: 420,
    height: 460,
    expected: {
      results: {
        initial: [['Count 0', 'Double 0'], ['Count 0', 'Double 0']],
        afterFirst: ['Count 1', 'Double 2'],
        disabled: ['Count 3', 'Double 6'],
        disabledClasses: true,
        textRetained: true,
        firstRemoved: true,
        freshView: true,
        remounted: ['Count 0', 'Double 0'],
        afterRemountPress: ['Count 1', 'Double 2'],
        second: ['Count 1', 'Double 2'],
        mountedInOrder: true,
      },
      // The counter has no <head>: the window keeps its default title.
      titles: [],
    },
  },
  todo: {
    width: 460,
    height: 600,
    expected: {
      results: {
        initial: {
          titles: ['Style the todo app', 'Try it on Android', 'Render Auwla on the desktop'],
          count: '2 left',
          addDisabled: true,
          clear: 'Clear finished (1)',
        },
        typed: { addDisabled: false },
        added: {
          titles: ['Style the todo app', 'Try it on Android', 'Buy milk', 'Render Auwla on the desktop'],
          count: '3 left',
          inputText: '',
          nativeOrder: true,
        },
        finished: {
          titles: ['Try it on Android', 'Buy milk', 'Render Auwla on the desktop', 'Style the todo app'],
          count: '2 left',
          clear: 'Clear finished (2)',
          sameView: true,
          classes: ['row', 'done'],
          scoped: true,
          nativeOrder: true,
        },
        doneOnly: { titles: ['Render Auwla on the desktop', 'Style the todo app'], selected: true },
        activeOnly: { titles: ['Try it on Android', 'Buy milk'], nativeOrder: true },
        cleared: { titles: [], message: ['Nothing here.'], count: '2 left', clearDisabled: true },
        allAgain: { titles: ['Try it on Android', 'Buy milk'], message: [], nativeOrder: true },
        deleted: { titles: ['Buy milk'], count: '1 left', nativeOrder: true },
      },
      // The title follows the open tasks: 2, then 3 after adding, 2 after finishing one,
      // 1 after deleting an open one. Clearing finished tasks leaves it as it is.
      titles: ['2 left · Todos', '3 left · Todos', '2 left · Todos', '1 left · Todos'],
      // What the app's file holds after the checks: the one task left, with its id.
      saved: { todos: [{ id: 4, title: 'Buy milk', done: false }] },
      // A second start, in a new window, reads the file again.
      reopened: {
        results: {
          // The saved task, not the first-start ones.
          shown: { titles: ['Buy milk'], count: '1 left' },
          added: { titles: ['Buy milk', 'Walk the dog'], count: '2 left' },
        },
        titles: ['1 left · Todos', '2 left · Todos'],
        // The new task's id follows the saved one's.
        saved: {
          todos: [
            { id: 4, title: 'Buy milk', done: false },
            { id: 5, title: 'Walk the dog', done: false },
          ],
        },
      },
    },
  },
  places: {
    width: 440,
    height: 760,
    expected: {
      results: {
        // The first start: six places, two of them visited. The bar is 2 of 6, 33%.
        initial: {
          names: ['Kyoto', 'Santorini', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia'],
          summary: '4 to go · 2 visited',
          progress: 'width: 33%;',
          counts: ['6', '4', '2'],
          selected: ['All'],
          pictures: true,
        },
        // Lisbon joins the top with its country; 2 of 7 visited is 29%.
        added: {
          names: ['Lisbon', 'Kyoto', 'Santorini', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia'],
          country: 'Portugal',
          summary: '5 to go · 2 visited',
          progress: 'width: 29%;',
          counts: ['7', '5', '2'],
          pictures: true,
        },
        visited: {
          classes: ['card', 'visited'],
          badge: ['✓ Been there'],
          button: 'Visited',
          summary: '4 to go · 3 visited',
          progress: 'width: 43%;',
        },
        visitedOnly: { names: ['Kyoto', 'Santorini', 'Reykjavík'], selected: ['Visited'] },
        removed: {
          names: ['Kyoto', 'Reykjavík'],
          summary: '4 to go · 2 visited',
          progress: 'width: 33%;',
          counts: ['6', '4', '2'],
        },
        allAgain: {
          names: ['Lisbon', 'Kyoto', 'Banff', 'Marrakech', 'Reykjavík', 'Patagonia'],
          selected: ['All'],
        },
      },
      // 4 to go, 5 after adding Lisbon, 4 after visiting Kyoto. Removing a visited place leaves it.
      titles: ['4 to go · Wanderlist', '5 to go · Wanderlist', '4 to go · Wanderlist'],
      // The menu bar the host built from the app's <head>: each item's label, shortcut and
      // whether it is enabled.
      menus: [
        {
          label: 'View',
          items: [
            ['All places', 'CmdOrCtrl+1', true],
            ['To visit', 'CmdOrCtrl+2', true],
            ['Visited', 'CmdOrCtrl+3', true],
          ],
        },
        {
          label: 'Places',
          items: [
            ['Mark all visited', null, true],
            ['Remove visited', null, true],
            ['Start over', null, true],
          ],
        },
      ],
      saved: {
        places: [
          { id: 7, name: 'Lisbon', country: 'Portugal', picture: 'horizon', visited: false },
          { id: 1, name: 'Kyoto', country: 'Japan', picture: 'kyoto', visited: true },
          { id: 3, name: 'Banff', country: 'Canada', picture: 'banff', visited: false },
          { id: 4, name: 'Marrakech', country: 'Morocco', picture: 'marrakech', visited: false },
          { id: 5, name: 'Reykjavík', country: 'Iceland', picture: 'reykjavik', visited: true },
          { id: 6, name: 'Patagonia', country: 'Argentina', picture: 'patagonia', visited: false },
        ],
      },
      // Then the host clicks items in the menu bar, as a person would, and reads the app after
      // each click (`read` in `src/places-probe.ts`).
      menuClicks: [
        {
          click: ['View', 'Visited'],
          read: { names: ['Kyoto', 'Reykjavík'], selected: ['Visited'], summary: '4 to go · 2 visited', empty: [] },
        },
        {
          // Nothing is visited afterwards, so the item greys out in the menu bar.
          click: ['Places', 'Remove visited'],
          read: { names: [], selected: ['Visited'], summary: '4 to go · 0 visited', empty: ['Nowhere visited yet'] },
          enabled: { 'Places/Remove visited': false, 'Places/Mark all visited': true },
        },
        {
          click: ['View', 'All places'],
          read: {
            names: ['Lisbon', 'Banff', 'Marrakech', 'Patagonia'],
            selected: ['All'],
            summary: '4 to go · 0 visited',
            empty: [],
          },
        },
      ],
      // Where Lynx lays the app out, `[left, width]` (`layout` in `src/places-probe.ts`), with the
      // window at its own width and then widened, as when it is maximized: the app fills the
      // narrow window, and stays a 560-pixel column in the middle of the wide one. Each figure
      // may be a pixel off, where a host rounds to its screen's pixels (`sameLayout`).
      layouts: [
        {
          width: 440,
          boxes: {
            app: [0, 440],
            track: [22, 396],
            segments: [[24, 130.5], [154.5, 131], [285.5, 130.5]],
            card: [20, 400],
            picture: [20, 400],
            composer: [0, 440],
          },
        },
        {
          width: 1400,
          boxes: {
            app: [420, 560],
            track: [442, 516],
            segments: [[444, 170.5], [614.5, 171], [785.5, 170.5]],
            card: [440, 520],
            picture: [440, 520],
            composer: [420, 560],
          },
        },
      ],
      reopened: {
        results: {
          shown: { names: ['Lisbon', 'Banff', 'Marrakech', 'Patagonia'], summary: '4 to go · 0 visited', counts: ['4', '4', '0'] },
          // A place with no country says so; its id follows the saved ones (the file below).
          added: { names: ['Oslo', 'Lisbon', 'Banff', 'Marrakech', 'Patagonia'], country: 'Somewhere new', summary: '5 to go · 0 visited' },
        },
        titles: ['4 to go · Wanderlist', '5 to go · Wanderlist'],
        saved: {
          places: [
            { id: 8, name: 'Oslo', country: '', picture: 'horizon', visited: false },
            { id: 7, name: 'Lisbon', country: 'Portugal', picture: 'horizon', visited: false },
            { id: 3, name: 'Banff', country: 'Canada', picture: 'banff', visited: false },
            { id: 4, name: 'Marrakech', country: 'Morocco', picture: 'marrakech', visited: false },
            { id: 6, name: 'Patagonia', country: 'Argentina', picture: 'patagonia', visited: false },
          ],
        },
      },
    },
  },
  // A page that fills a phone's screen. The host gives the sizes of the bars over it as the Android
  // app does: a status bar of 24 pixels and a navigation bar of 16, then, for the second layout,
  // the phone turned on its side, with a cutout at its left.
  phone: {
    width: 360,
    height: 640,
    startData: {
      safeArea: { top: 24, right: 0, bottom: 16, left: 0 },
      device: { online: true, visible: true, dark: false, languages: ['tw-GH', 'en'] },
    },
    expected: {
      results: {
        title: 'Running in a native host',
        header: [0, 0, 74],
        titleBox: [0, 24, 20],
        card: [0, 74, 40],
        footer: [0, 190, 30],
      },
      titles: [],
      // Copying and pasting go to the host and back.
      read: {
        pasted: 'Copied in a native host',
        shareButtons: 0,
        features: `knows no place, notifications ${Notification.isSupported() ? 'granted' : 'denied'}`,
        picked: `kyoto.jpg ${statSync(PICTURE).size} image/jpeg, long.txt ${LONG_TEXT} text/plain`,
        picture: 'shown',
      },
      // The phone's network goes and comes back, the app is left and returned to, and the person picks
      // the dark look, and then the light one again. The engine can't be told of it, so the styles ask the page.
      device: [
        { state: {}, read: { shown: 'online, light, back 0 times, reads tw-GH', look: 2 } },
        { state: { online: false }, read: { shown: 'offline, light, back 0 times, reads tw-GH', look: 2 } },
        { state: { visible: false }, read: { shown: 'online, light, back 0 times, reads tw-GH', look: 2 } },
        { state: { dark: true }, read: { shown: 'online, dark, back 1 times, reads tw-GH', look: 3 } },
        { state: {}, read: { shown: 'online, light, back 1 times, reads tw-GH', look: 2 } },
      ],
      layouts: [
        {
          width: 640,
          safeArea: { top: 0, right: 0, bottom: 10, left: 32 },
          boxes: { header: [0, 0, 50], titleBox: [0, 0, 20], card: [32, 50, 40], footer: [0, 160, 30] },
        },
      ],
    },
  },
  // Pages that move into one another, as the Android app asks for, and elements that animate.
  motion: {
    width: 360,
    height: 640,
    startData: { pageMotion: true },
    expected: {
      results: {
        barStays: true,
        aloneWhileMoving: true,
        samePlace: true,
        // Heard from just after it began.
        lynxPlayed: ['animationend'],
        title: 'Second',
      },
      titles: [],
      goBack: true,
      // The list is where it was left, and each row stays while it leaves: one with a class, one with
      // a function. What its styles take from the page around it changed while it rested.
      read: { scrolledBack: 240, newLook: [30, 30], going: 'going', played: ['animationstart', 'animationend'], rows: [2, 2, 0], views: 2 },
    },
  },
  // Colors that classes and styles give and take, and movements that go on while their element is restyled. It is what to
  // look at first with another Lynx (`wiki/native/style-engines.md`).
  styles: {
    width: 412,
    height: 800,
    expected: {
      results: [
        'colors as they come: right',
        'colors after another change: right',
        'colors as they go: right',
        'colors once more: right',
        'line height: right',
        'variable of the theme: right',
        'important: right',
        'important of its own: right',
        'padding of a scroller: right',
        'keyframes: right',
        'keyframes, restyled: right',
        'transition: right',
        'transition, restyled: right',
        'from code: right',
        'from code, restyled: right',
      ],
      titles: [],
    },
  },
  // Fields with their own keyboards and limits, several lines of text, a finger held down, and a row
  // that scrolls sideways.
  form: {
    width: 360,
    height: 640,
    expected: {
      results: {
        told: ['password', 'go', 8, null],
        locked: true,
        typing: '6 letters, 1 lines, focus password, held 0, pressed 0',
        after: '6 letters, 3 lines, focus none, held 1, pressed 0',
        about: 'One\nTwo\nThree',
        tag: 'textarea',
        sideBySide: 120,
        card: 50,
        // What the app has, and what the controls show.
        binds: {
          start: ['x false eco 70 2 b tu', 'x false true false 70 2 b tu'],
          changed: ['y true sport 82.5 4 c tu+we', 'y true false true 82.5 4 c tu+we'],
          written: ['z false eco 60 1 a mo+tu', 'z false true false 60 1 a mo+tu'],
        },
      },
      titles: [],
      layouts: [{ width: 640, boxes: { card: 80 } }],
    },
  },
  // The ways of Auwla's own docs to write components, state, lists, refs, data and routes: what each
  // part shows, and what it shows after each press.
  core: {
    width: 360,
    height: 640,
    expected: {
      results: {
        slots: ['Settings Unsaved Cancel Untitled Empty', 'Settings Saved Cancel Undo Untitled Empty'],
        swapped: ['GridList small', 'ListList big'],
        tree: ['abcd', 'abcxd'],
        returning: ['Waiting', 'Ready', 'Waiting'],
        builtins: ['Hi quiet you refs', 'Hi loud you refs'],
        pager: ['one 200 x 60, page 0', 'three 200 x 60, page 2', 'one 200 x 60, page 0', 'one 200 x 60, page 1'],
        // At the bottom of the page, though it is written in a list that scrolls.
        dialog: ['closed 0', 'closed 0, 360 x 100 at 540', 'back: true', 'closed 1', 'back: false'],
        glass: ['blur-view', '8px', 'frost'],
        // Given to Lynx whole, with the shapes of other components, conditions and lists in it. The words are "off" and "a < b".
        drawings: [
          drawing('none', '<path d="M5 12l4 4" stroke-width="2"/><circle cy="4" r="1" cx="4"/><circle cy="4" r="1" cx="8"/>(4 outlines at 2 0)'),
          drawing('#ff0000', '<path d="M5 12l4 4" stroke-width="3"/><g><rect width="4" height="4"/></g><circle cy="4" r="1" cx="4"/><circle cy="4" r="1" cx="8"/><circle cy="4" r="1" cx="12"/>(5 outlines at 2 0)'),
          '24 x 30',
          // A rule's width, and the attribute's height.
          '50 x 30',
        ],
        written: ['no id', 'an id'].map((id) => `Tuesday 22 December | 17:05 | GH₵1,234.50 | 1,234.5 | ${id}`),
        screenReader: ['Sounds', 'switch', 'checked', 'true'],
        state: ['0 2 old 1 0', '1 5 new 2 1'],
        lists: ['cc aa bb first c', 'aa cc dd first a'],
        refs: ['2 refs', '3 refs'],
        longList: [
          'row 0, row 1, row 2, row 3, row 4 (a few made)',
          'row 100, row 101, row 102, row 103, row 104 (a few made)',
          'row 0, row 1, row 2, row 3, row 4 (a few made)',
          'row 199, new, row 1, row 2, row 3 (a few made)',
          ' (a few made)',
          'one, two (a few made)',
        ],
        data: ['item 1', 'item 2', 'no third'],
        form: ['idle', 'a name, please', 'hello Ama'],
        routes: ['Home', 'Settings 0 Pick one', 'Settings 0 Profile photo', 'Settings 0 Security', 'Home'],
        keyed: ['Ama!', 'Kofi'],
      },
      titles: [],
    },
  },
  // Pages that load their data before they show, from the one the app opens at.
  routed: {
    width: 360,
    height: 640,
    startData: { path: '/old' },
    expected: {
      results: { opened: 'one, none', meanwhile: 'one, none', next: 'two, red' },
      titles: [],
    },
  },
  // Native code of an app's own: the desktop has one of its two plugins.
  plugins: {
    width: 360,
    height: 640,
    expected: {
      results: {
        torch: 'This device has no torch.',
        // One that fails, and one that its class does not open to the page.
        said: 'hi {"deep":[1,true,null]} | 5 | later | OperationError | NotSupportedError',
        ticks: 'at least 3',
      },
      titles: [],
    },
  },
  // The universal starter (`auwla-create --template universal`, `tasks-probe.ts`), as written from
  // the templates into a project named `tasks`.
  tasks: {
    width: 460,
    height: 640,
    expected: {
      results: {
        initial: {
          tasks: ['Edit src/App.auwla and save to see instant updates', 'Toggle a task or filter the list—no hooks or signals needed'],
          badge: '2 left',
          addDisabled: true,
          filters: { labels: ['All (2)', 'Active (2)', 'Done (0)'], selected: ['All (2)'] },
          clear: 0,
        },
        typed: { addDisabled: false },
        added: {
          tasks: ['Buy milk', 'Edit src/App.auwla and save to see instant updates', 'Toggle a task or filter the list—no hooks or signals needed'],
          badge: '3 left',
          inputText: '',
        },
        ticked: {
          tasks: ['Buy milk (done)', 'Edit src/App.auwla and save to see instant updates', 'Toggle a task or filter the list—no hooks or signals needed'],
          badge: '2 left',
          filters: { labels: ['All (3)', 'Active (2)', 'Done (1)'], selected: ['All (3)'] },
          clear: ['Clear done'],
        },
        doneOnly: {
          tasks: ['Buy milk (done)'],
          filters: { labels: ['All (3)', 'Active (2)', 'Done (1)'], selected: ['Done (1)'] },
        },
        cleared: {
          tasks: ['Edit src/App.auwla and save to see instant updates', 'Toggle a task or filter the list—no hooks or signals needed'],
          badge: '2 left',
          clear: 0,
        },
        removed: { tasks: ['Edit src/App.auwla and save to see instant updates'], badge: '1 left' },
      },
      titles: [],
    },
  },
  // The universal full-stack starter (`auwla-create --template universal-fullstack`,
  // `notes-probe.ts`), as written from the templates into a project named `notes`, on its own
  // built server, which starts with no notes.
  notes: {
    width: 460,
    height: 640,
    needsServer: true,
    expected: {
      results: {
        initial: { notes: [], badge: '0 open', empty: ['No notes yet.'], error: [] },
        refused: { notes: [], badge: '0 open', empty: ['No notes yet.'], error: ['Write something first.'] },
        added: { notes: ['From the desktop'], badge: '1 open', empty: [], error: [] },
        ticked: { notes: ['From the desktop (done)'], badge: '0 open', empty: [], error: [] },
        deleted: { notes: [], badge: '0 open', empty: ['No notes yet.'], error: [] },
      },
      // The title counts the open notes. Until the notes arrive, it is the loading message, as
      // every value still loading is.
      titles: ['Loading…', '0 open · notes', '1 open · notes', '0 open · notes'],
    },
  },
};


// A clipboard of the checks' own: they neither need a screen, as the PC's does on Linux, nor write
// over what the person has copied.
let copied = '';
clipboard.writeText = (text) => {
  copied = text;
};
clipboard.readText = () => copied;

/** What Lynx is given for the core fixture's drawing, with this fill and these shapes. Its colors are said in the words that Lynx knows. */
function drawing(fill, shapes) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="#000000" fill="${fill}">${shapes}</svg>`;
}

function argumentAfter(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

function fail(...message) {
  console.error(...message);
  app.exit(1);
}

const settings = APPS[appName];
if (settings === undefined || bundle === undefined) {
  console.error(`Usage: lynxtron desktop-smoke.js --app <${Object.keys(APPS).join('|')}> --bundle <file> [--server <url>]`);
  process.exit(1);
}
if (settings.needsServer === true && server === undefined) {
  console.error(`The ${appName} app needs its server: --server <url>.`);
  process.exit(1);
}

app.on('window-all-closed', () => {
  app.quit();
});

app.whenReady().then(async () => {
  await loadPlugins(bundle);
  const folder = mkdtempSync(join(tmpdir(), 'auwla-lynx-'));

  // Nobody is here to pick files, so the dialog answers by itself.
  const longText = join(folder, 'long.txt');
  writeFileSync(longText, 'a'.repeat(LONG_TEXT));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [PICTURE, longText] });
  const host = hostApp({
    name: appName,
    bundle,
    ...(server === undefined ? {} : { server }),
    dataFolder: folder,
    width: settings.width,
    height: settings.height,
    windowless: true,
    ...(settings.startData === undefined ? {} : { startData: settings.startData }),
    fail,
  });

  host.open({ check: 'exercise' });

  runChecks({
    file: host.file,
    titles: host.titles,
    shownTitle: () => host.showing().getTitle(),
    nextResults: host.nextResults,
    ask: (check) => {
      const results = host.nextResults();
      host.send({ check });
      return results;
    },
    resize: (width) => {
      host.showing().setSize(width, settings.height);
      // A resize sends no event to wait for. Lynx lays the page out within a frame or two.
      return new Promise((resolve) => {
        setTimeout(resolve, 500);
      });
    },
    setSafeArea: (safeArea) => {
      host.send({ safeArea });
    },
    setDevice: (state) => {
      host.send({ device: { ...settings.startData.device, ...state } });
    },
    goBack: () => {
      host.send({ back: true });
    },
    // The second start reads the file again, as a real restart would.
    reopen: () => {
      const results = host.nextResults();
      host.open({ check: 'reopened' });
      return results;
    },
  }).then(() => {
    // Passing checks leave nothing behind. A failing run keeps the file to look at.
    rmSync(folder, { recursive: true, force: true });
    app.quit();
  }, (error) => {
    fail(error.message, ...(error.details ?? []));
  });
});

/** What the app has saved in `localStorage`, by its own keys and with each JSON text parsed, for the checks to compare. */
function parsedValues(values) {
  return Object.fromEntries(Object.entries(values).map(([key, text]) => [key.replace(/^localStorage:/, ''), JSON.parse(text)]));
}

/** A failed check: `details` are printed after the message, to see what was there instead. */
function mismatch(message, ...details) {
  return Object.assign(new Error(message), { details });
}

/** The menu bar's item at `path`, menu labels then the item's: `['View', 'Visited']`. */
function menuItemAt(path) {
  let items = Menu.getApplicationMenu()?.items ?? [];
  let found;
  for (const label of path) {
    found = items.find((entry) => entry.label === label);
    if (found === undefined) {
      throw mismatch(`The ${appName} menu bar has no "${path.join(' > ')}".`, menuBarNow());
    }
    items = found.submenu?.items ?? [];
  }
  return found;
}

/**
 * Whether the boxes Lynx laid out match the expected ones to within a pixel. Lynx lays out in
 * fractions of a pixel, and a host may round them to its screen's pixels: on Windows a 130.5-pixel
 * segment comes back as 131. A box off by more than that is a different layout.
 */
function sameLayout(actual, expected) {
  if (typeof expected === 'number') {
    return typeof actual === 'number' && Math.abs(actual - expected) <= 1;
  }
  if (Array.isArray(expected)) {
    return Array.isArray(actual)
      && actual.length === expected.length
      && expected.every((item, index) => sameLayout(actual[index], item));
  }
  if (expected !== null && typeof expected === 'object') {
    const keys = Object.keys(expected);
    return actual !== null
      && typeof actual === 'object'
      && Object.keys(actual).length === keys.length
      && keys.every((key) => sameLayout(actual[key], expected[key]));
  }
  return actual === expected;
}

/**
 * Compare one start's results, window titles, menu bar and saved values with what they must be.
 * `stage` names the start in a failure's message.
 */
function compareStart(stage, expected, { results, titles, shownTitle, file }) {
  const lastTitle = expected.titles.at(-1) ?? DEFAULT_TITLE;
  const values = readSavedValues(file);

  if (!isDeepStrictEqual(results, expected.results)) {
    throw mismatch(`Unexpected ${appName} results${stage}.`, JSON.stringify(results, null, 2));
  }
  if (!isDeepStrictEqual(titles, expected.titles) || shownTitle !== lastTitle) {
    throw mismatch(`Unexpected ${appName} window titles${stage}.`, { titles, shownTitle });
  }
  if (expected.menus !== undefined && !isDeepStrictEqual(menuBarNow(), expected.menus)) {
    throw mismatch(`Unexpected ${appName} menu bar${stage}.`, JSON.stringify(menuBarNow(), null, 2));
  }
  if (expected.saved !== undefined && !isDeepStrictEqual(parsedValues(values), expected.saved)) {
    throw mismatch(`Unexpected ${appName} saved values${stage}.`, JSON.stringify(parsedValues(values), null, 2), `(in ${file})`);
  }
}

/**
 * The app's checks, in order. Each step waits for the page's results, then compares them.
 *
 * 1. The first start's `exercise` check: results, titles, menu bar and saved values.
 * 2. For an app with menus, clicks on items in the menu bar, each followed by the `read` check,
 *    and the items' states afterwards.
 * 3. For an app with layouts to check, the window at each width, and the `layout` check.
 * 4. For an app that saves values, a second start in a new window, from the saved file.
 *
 * - `titles`: every title the app has set, which this empties for the second start.
 * - `nextResults`: gives the next results the page sends.
 * - `shownTitle`: the title of the window showing the app.
 * - `ask`: runs a check in the showing window, and gives its results.
 * - `resize`: gives the showing window a new width, and waits for Lynx to lay the page out again.
 * - `setSafeArea`: tells the showing window's page what a phone draws over at each edge.
 * - `setDevice`: tells the page how the phone's network, look and place in front now are.
 * - `goBack`: presses the phone's back button.
 * - `reopen`: opens the second window, and gives its `reopened` results.
 */
async function runChecks({ file, titles, shownTitle, nextResults, ask, resize, setSafeArea, setDevice, goBack, reopen }) {
  const timeout = setTimeout(() => {
    fail(`Timed out waiting for the ${appName} results.`);
  }, 30_000);

  const { expected } = settings;

  const results = await nextResults();
  compareStart('', expected, { results, titles: [...titles], shownTitle: shownTitle(), file });
  const firstTitles = [...titles];

  for (const step of expected.menuClicks ?? []) {
    const label = step.click.join(' > ');
    menuItemAt(step.click).click();
    const read = await ask('read');
    if (!isDeepStrictEqual(read, step.read)) {
      throw mismatch(`Unexpected ${appName} app after clicking ${label}.`, JSON.stringify(read, null, 2));
    }
    for (const [path, enabled] of Object.entries(step.enabled ?? {})) {
      if (menuItemAt(path.split('/')).enabled !== enabled) {
        throw mismatch(`After clicking ${label}, ${path} should be ${enabled ? 'enabled' : 'disabled'}.`, menuBarNow());
      }
    }
  }

  if (expected.goBack === true) {
    goBack();
  }
  if (expected.read !== undefined) {
    const read = await ask('read');
    if (!isDeepStrictEqual(read, expected.read)) {
      throw mismatch(`Unexpected ${appName} app.`, JSON.stringify(read, null, 2));
    }
  }

  for (const step of expected.device ?? []) {
    setDevice(step.state);
    const read = await ask('device');
    if (!isDeepStrictEqual(read, step.read)) {
      throw mismatch(`Unexpected ${appName} app when ${JSON.stringify(step.state)}.`, JSON.stringify(read));
    }
  }

  for (const layout of expected.layouts ?? []) {
    await resize(layout.width);
    if (layout.safeArea !== undefined) {
      setSafeArea(layout.safeArea);
    }
    const boxes = await ask('layout');
    if (!sameLayout(boxes, layout.boxes)) {
      throw mismatch(`Unexpected ${appName} layout in a ${layout.width}-pixel window.`, JSON.stringify(boxes));
    }
  }

  if (expected.reopened !== undefined) {
    // The second start's titles are its own.
    titles.length = 0;
    const reopened = await reopen();

    compareStart(' after reopening', expected.reopened, { results: reopened, titles: [...titles], shownTitle: shownTitle(), file });
  }

  clearTimeout(timeout);
  console.log(`The ${appName} checks passed.`, { titles: firstTitles });
}
