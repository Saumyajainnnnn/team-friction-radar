# Team Friction Radar demo

[The fictional dataset](radar-demo-data.json) contains 18 Jira tasks and 10 Confluence decision records. It can be used manually or with a connected Atlassian assistant. Publishing this file to GitHub does not create live records.

1. Confirm the target test site, Jira project keys and Confluence space. Map delivery and platform to existing projects. With one project, use it for both roles and expect no cross-project finding.
2. Search Jira for the radar-demo label and check both products for matching titles. Resolve failed searches before writing. Reuse exact demo records to avoid duplicates.
3. Create missing tasks with their supplied summaries and labels. Keep them fictional and unassigned. Avoid notifying real users. Map the local IDs to the actual Jira keys.
4. Create each Confluence page with the supplied title. Use separate paragraphs for the following lines, replacing placeholders with values from the dataset. Link each related Jira key under Related work. Add the page URL to the corresponding task descriptions.

       Fictional case study for Team Friction Radar
       {outcome}
       {body}
       Reason category · {reason}
       Related work

5. Link task 17 as blocking 15 and task 18 as blocking 16. For newly created tasks 13 and 14, move them to Done and back to an open status using available workflow transitions. Verify both histories.
6. Check that all 18 tasks and 10 pages exist and links work in both directions. Search for login provider and verify three matching pages. With only these records in the scan, expect four waiting groups, one reopened group and, when using separate projects, one cross-project group.

No app deployment or permission changes are needed to load these records into an existing demo installation.
