# Status

Started 21:25, finished about 21:48 on 30 Nov 2026 (hard stop was 23:00).

## Done (all milestones)
| Milestone | Commit | Tests after |
|---|---|---|
| Baseline (existing API, migrations, seed, demo console) | `c1ea706` | 31 / 31 |
| M1 Frontend: project list, project page, shared api/ui/css | `581be3d` | 35 / 35 |
| M2 package.json import | `03c0b3b` | 39 / 39 |
| M3 Version checker (migration 002, registry, 12h cache, badges) | `43df3b1` | 45 / 45 |
| M4 Security scanner (migration 003, OSV, tarball + text analysis, typosquat, async) | `ecf8861` | 60 / 60 |
| M5 Dashboard | `8306287` | 64 / 64 |
| README + this file | final commit | 64 / 64 |

## Not done / cut
Nothing from the brief was cut. Out of scope and listed in the README: authentication, transitive
dependencies, other ecosystems, scans that survive a server restart.

## Verification notes
- All outside HTTP is faked in tests; the suite needs no internet.
- Checked in a browser: list/search/create/edit/delete, field errors, Escape/focus, import dialog,
  live version check against the real npm registry, text scan, dashboard.
- Live project scan of the sample "Orders API" (express, mongodb, lodash 4.17.15, jest, nodemon) against the
  real npm registry and OSV.dev: all 5 tarballs downloaded, integrity-verified and analysed in ~2 s; found the
  5 real lodash 4.17.15 advisories (incl. CVE-2021-23337, CVE-2020-8203). Rules were then tuned to cut noise
  (cloud metadata IPs, .d.ts files, per-package risk scoring); 66 / 66 tests pass.
