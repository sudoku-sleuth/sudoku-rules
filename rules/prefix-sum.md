---
name: Prefix Sum
url: https://rules.sudoku-sleuth.com/prefix-sum.md
kind: prefix-sum
shape: Outside
parameters:
  cells:
    type: list<cell>
    description: The ordered ray from the clue.
    default: Required.
  stop:
    type: enum{target,given,crust}
    description: A stopping cell reads the target number, is a supplied given, or holds a listed crust digit.
    default: Required.
  target:
    type: optional<number>
    description: The target number; required for target mode.
    default: Absent.
  crusts:
    type: list<digit>
    description: The crust digits; the first encountered crust stops the prefix.
    default: Empty list.
  include:
    type: boolean
    description: Include the stopping cell in the total.
    default: false.
  channel:
    type: Channel
    description: Read printed digits (D) or effective values (V).
    default: D.
  total:
    type: number
    description: The required selected total.
    default: Required.
  occurrence:
    type: enum{first,any}
    description: Whether the prefix ends at the first stopping cell, or the rule holds when any stopping cell has a prefix that totals the clue.
    default: first.
layer: rule
---


# Prefix Sum

Read from the clue up to a stopping cell. Stop at a target number in the selected channel, a given, or a listed crust digit. The stopping cell is excluded unless include is true. A stopping cell must exist.

Occurrence says which stopping cell counts. With first, the default, the prefix ends at the first stopping cell. With any, the rule holds when some stopping cell has a prefix that totals the clue, so a later stopping cell can satisfy it when the first does not.

The choice matters only when the stopping number can repeat along the line. A printed digit occurs once in a complete row or column, so first and any pick the same cell there. An effective value can repeat in a row or column, because value modifiers and mapped values give different digits the same value. On the value channel first and any are therefore different rules, and the setter's wording decides which one a case uses. A crust stop always reads printed digits.

## Parameters

| Parameter | Type | Meaning | Default |
| --- | --- | --- | --- |
| cells | `list<cell>` | The ordered ray from the clue. | Required. |
| stop | `enum{target,given,crust}` | A stopping cell reads the target number, is a supplied given, or holds a listed crust digit. | Required. |
| target | `optional<number>` | The target number; required for target mode. | Absent. |
| crusts | `list<digit>` | The crust digits; the first encountered crust stops the prefix. | Empty list. |
| include | `boolean` | Include the stopping cell in the total. | false. |
| channel | `Channel` | Read printed digits (D) or effective values (V). | D. |
| total | `number` | The required selected total. | Required. |
| occurrence | `enum{first,any}` | `first` ends the prefix at the first stopping cell; `any` holds when some stopping cell has a prefix that totals the clue. | first. |

## Maths

Class: **with aggregates**.

The [shared predicates](predicates.md) define the notation and every named predicate.

```text
if occurrence = "first" then ((∃c∈cells: prefixStop(c,stop,target,crusts,channel)) ∧ aggregate(selectedPrefix(cells,prefixSelection(stop,target,crusts,include),channel),channel,"sum") = total) else exists i∈[0,|cells|): ((if stop = "target" then (present(target) and (read(cells[i],channel) = unwrap(target))) else if stop = "crust" then (D(cells[i]) in crusts) else given(cells[i])) and (if include then (aggregate(first(cells,(i + 1)),channel,"sum") = total) else (aggregate(first(cells,i),channel,"sum") = total)))
```

With occurrence first, a stopping cell exists, the prefix ends at the first stopping cell, and its total equals the clue. With occurrence any, some index i of the ray has a stopping cell (the target read on the channel, a given, or a crust digit read as a printed digit), and the cells before it, or up to and including it when include is true, total the clue on the channel.

## Example

````markdown
---
format: open-rules
title: Prefix Sum example
setter: Example
source: ""
case: ""
library: https://rules.sudoku-sleuth.com/
status: read
---

```rules
sudoku 9x9
prefix-sum r1c1-r1c2-r1c3 stop "target" target 9 total 3
```
````

Satisfies the rule: Digits 1,2,9: the prefix before 9 totals 3.

Breaks the rule: Digits 1,3,9: the prefix totals 4.

### Any stopping cell

```rules
prefix-sum r1c1-r1c2-r1c3-r1c4 stop "target" target 5 total 9 channel "V" occurrence "any"
```

Two cells with different digits can read the same effective value, so the stopping number can repeat on the value channel. Satisfies the rule: r1c1 to r1c4 hold digits 1,2,3,4 and read the values 1,5,3,5. The second 5 has a prefix totalling 1+5+3 = 9, which is enough with occurrence any. With occurrence first this line breaks the rule, because the first 5 has a prefix totalling 1. Breaks the rule: the same digits read the values 1,5,3,4. The only 5 has a prefix totalling 1.
