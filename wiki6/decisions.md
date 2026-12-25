# Decisions

On 2026-12-13 the user asked for one tuned list algorithm and said
“it needs to be correct not subset that people will be restricted”.

Share identity matching, first occurrence handling, removal order and movement planning.
Keep row construction and disposal specific to the representation. A compiled row can
own one element. A value slot can hold text, a component, a changing fragment, an array
or a page. Use live boundaries when moving a range. Preserve lazy key evaluation,
holes, inherited elements, coercion, duplicate keys, reentry, failure recovery, leave
transitions, cleanup order and server adoption.

Evaluate the optimizations separately. A compiler unable to prove a method target or
the lifetime of a closure must preserve the general implementation. No syntax or store
style is required of the user. Keep the scheduler contract.
