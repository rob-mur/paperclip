# Count automatic attempts past the hour

Bug fix. The attempt number in a task's activity counted the last hour only, so it stayed at 4 however often the sweep continued the task (MAC-4166). It now counts every attempt since the last successful run or act of a person

## Upstream

[#28554](https://github.com/paperclipai/paperclip/issues/28554), filed 2027-01-01

## Remove when

`assigned-work-invariant.test.ts` "numbers each automatic attempt one higher, past the hourly window" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(recovery): number automatic attempts across the hourly window"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/assigned-work-invariant.test.ts"
    ],
    "name": "numbers each automatic attempt one higher, past the hourly window"
  }
}
```
