# @pm/schedule

The critical path calculation of the programme written in the app
(`docs/design/programme.md` §3). Pure: no clock, no database. The API and the web editor call
the same `schedule(input)`.

| File          | Holds                                                           |
| ------------- | --------------------------------------------------------------- |
| `work-days.ts`| One calendar as a sorted list of working days                   |
| `network.ts`  | The input checks and the graph, in dependency order             |
| `rules.ts`    | The four link types: the only place a link becomes a date       |
| `forward.ts`  | Early dates                                                     |
| `backward.ts` | Late dates and free float                                       |
| `schedule.ts` | The entry point and the floats                                  |

A refusal is a `ScheduleError` with a code and the activities to look at.

Measured: 20 000 activities and 60 000 links, five runs in one process, took 0.29 to 0.50 s on
Node 22 with four cores.
