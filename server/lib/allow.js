'use strict';
/* What a Jira or Confluence write may touch. Anything outside the lists is refused before it is sent.
   editJiraIssue: description, due date, labels, assignee (owner changes), the sprint field, the impediment flag and the project's own mapped fields.
   createJiraIssue: the project key, the issue type, summary, description, parent, labels, due date, assignee and the fields the PM set under
   Connection mapping and "Fill when pushing new work" for this project. Nothing else (no project move, no reporter, no security level, no links). */
const EDIT_BASE = ['description', 'duedate', 'labels', 'assignee', 'customfield_10020', 'customfield_10021'];
const CREATE_BASE = ['labels', 'duedate', 'assignee', 'priority'];
const TOP_EDIT = ['cloudId', 'issueIdOrKey', 'fields', 'contentFormat'];
const TOP_CREATE = ['cloudId', 'projectKey', 'issueTypeName', 'summary', 'description', 'parent', 'additional_fields', 'assignee_account_id', 'transition', 'contentFormat'];
const TOP_COMMENT = ['cloudId', 'issueIdOrKey', 'commentBody', 'contentFormat'];
const TOP_TRANSITION = ['cloudId', 'issueIdOrKey', 'transition'];
const TOP_CPAGE = ['cloudId', 'spaceId', 'parentId', 'title', 'body', 'contentFormat'];
const TOP_UPAGE = ['cloudId', 'pageId', 'title', 'body', 'contentFormat', 'versionMessage'];

function projectCfg(store, pid) {
  const ids = new Set(), g = p => { try { const d = store.get('projects/' + pid + '/' + p); return d && d.exists ? d.data : null; } catch (e) { return null; } };
  const jf = pid ? g('project/jira_fields') : null, integ = pid ? g('project/integrations') : null;
  if (jf) { Object.values(jf.map || {}).forEach(v => v && ids.add(String(v))); (jf.extra || []).forEach(x => x && x.id && ids.add(String(x.id))); Object.keys(jf.fill || {}).forEach(k => ids.add(k)); }
  return { fieldIds: ids, jiraKey: integ && integ.jira && integ.jira.projectKey ? String(integ.jira.projectKey) : '', confSpace: integ && integ.confluence && integ.confluence.spaceId ? String(integ.confluence.spaceId) : '' };
}
const extra = (obj, ok) => Object.keys(obj || {}).filter(k => !ok.includes(k));
const ownIssue = (key, jiraKey) => !jiraKey || String(key || '').toUpperCase().startsWith(jiraKey.toUpperCase() + '-');

/* returns '' when fine, else a plain sentence saying what is not allowed */
function check(tool, input, store, pid) {
  input = input || {}; const c = projectCfg(store, pid);
  switch (tool) {
    case 'editJiraIssue': {
      let x = extra(input, TOP_EDIT); if (x.length) return 'PM Pilot does not send ' + x.join(', ') + ' to Jira.';
      if (!ownIssue(input.issueIdOrKey, c.jiraKey)) return input.issueIdOrKey + ' is not an item of this project (' + c.jiraKey + ').';
      x = extra(input.fields, EDIT_BASE.concat([...c.fieldIds])); if (x.length) return 'The field ' + x.join(', ') + ' is not one PM Pilot manages, so it was not changed.';
      if (!input.fields || !Object.keys(input.fields).length) return 'There is nothing to change.'; return '';
    }
    case 'createJiraIssue': {
      let x = extra(input, TOP_CREATE); if (x.length) return 'PM Pilot does not send ' + x.join(', ') + ' to Jira.';
      if (c.jiraKey && input.projectKey && String(input.projectKey).toUpperCase() !== c.jiraKey.toUpperCase()) return 'New work can only be created in ' + c.jiraKey + ' for this project.';
      x = extra(input.additional_fields, CREATE_BASE.concat([...c.fieldIds])); if (x.length) return 'The field ' + x.join(', ') + ' is not in Connection mapping or "Fill when pushing new work", so it was not sent.'; return '';
    }
    case 'addCommentToJiraIssue': { const x = extra(input, TOP_COMMENT); if (x.length) return 'PM Pilot does not send ' + x.join(', ') + ' to Jira.'; return ownIssue(input.issueIdOrKey, c.jiraKey) ? '' : input.issueIdOrKey + ' is not an item of this project (' + c.jiraKey + ').'; }
    case 'transitionJiraIssue': { const x = extra(input, TOP_TRANSITION); if (x.length) return 'PM Pilot does not send ' + x.join(', ') + ' to Jira.'; return ownIssue(input.issueIdOrKey, c.jiraKey) ? '' : input.issueIdOrKey + ' is not an item of this project (' + c.jiraKey + ').'; }
    case 'createConfluencePage': { const x = extra(input, TOP_CPAGE); if (x.length) return 'PM Pilot does not send ' + x.join(', ') + ' to Confluence.'; return c.confSpace && String(input.spaceId) !== c.confSpace ? 'Pages can only be created in this project\'s Confluence space.' : ''; }
    case 'updateConfluencePage': { const x = extra(input, TOP_UPAGE); return x.length ? 'PM Pilot does not send ' + x.join(', ') + ' to Confluence.' : ''; }
    default: return 'This build does not make that change: ' + tool;
  }
}
module.exports = { check, projectCfg, EDIT_BASE, CREATE_BASE };
