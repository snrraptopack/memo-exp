/**
 * The HTML the table must render, written by hand from the data: the gate every renderer passes
 * before it is timed. With markers it carries what the browser adopts (`wiki/compiler/delivery.md`,
 * "Adopting existing nodes"): the root's key, the table's creation `0`, the list's anchors, and
 * before each row its value anchor and its creation, numbered under the list's site `1`.
 */
import { rows, selected } from './data.js';

type Row = (typeof rows)[number];

const REMOVE_CELL = '<td class="col-md-1"><a><span class="glyphicon glyphicon-remove" aria-hidden="true"></span></a></td>';

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function rowHtml(row: Row): string {
  const open = row.id === selected ? '<tr class="danger">' : '<tr>';
  return open +
    `<td class="col-md-1">${row.id}</td>` +
    `<td class="col-md-4"><a>${escapeText(row.label)}</a></td>` +
    REMOVE_CELL +
    '<td class="col-md-6"></td>' +
    '</tr>';
}

export function expectedHtml(markers: boolean, key: string): string {
  const open = '<table class="table table-hover table-striped test-data"><tbody>';
  const close = '</tbody></table>';
  if (!markers) return open + rows.map(rowHtml).join('') + close;

  const marked = rows.map((row, index) => `<!--aw:value--><!--[1r${index}v:0-->` + rowHtml(row)).join('');
  return `<!--aw:r:${key}--><!--[0-->` + open + '<!--aw:list-->' + marked + close + '<!--/aw-->';
}
