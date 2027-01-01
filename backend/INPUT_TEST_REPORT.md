# BriefReady analysis input matrix

## Scope

The automated matrix in `tests/test_input_matrix.py` contains 30 realistic
requests covering domains, ambiguity, dates, money, technical terminology,
responsibilities, formatting and a near-maximum-length request.

The additional `tests/test_learning_platform.py` suite covers a complete
student/faculty/administrator learning-management request, including role
modules, payments, language/device support, technology, performance targets,
responsibilities, conditional budgets and four timeline milestones.

`tests/test_grocery_delivery.py` uses the verbatim online grocery delivery
request from the supplied PDF. `tests/test_general_domains.py` adds five
unrelated domains: veterinary appointments, construction reporting, music
lessons, auto repair and event coordination.

## Result

- Scenarios: 30 matrix scenarios, 8 learning-platform checks, 5 grocery-delivery checks, 6 pipeline checks and 6 general-domain checks
- Scenario invariant checks: 30 passed
- Learning-platform regression checks: 8 passed
- Grocery-delivery regression checks: 5 passed
- Domain-neutral pipeline checks: 6 passed
- General-domain checks: 6 passed
- Total backend tests: 113 passed
- Failed scenarios: 0
- Evidence rule: every extracted requirement and vague-expression evidence was
  verified as an exact substring of the original request.

## Bugs corrected

- Mobile applications written as “mobile application” were not recognised by
  the project-type matcher; the matcher now accepts both application and app
  forms.
- Domain-specific project types for college, healthcare appointments,
  e-learning, task management, food delivery, finance, inventory, real estate
  and event management are now recognised before generic website matching.

## Known limitations

The analyser remains deterministic and rule-based. It cannot infer intent that
is absent from the request, and unusual synonyms may still be classified as a
generic website or left unconfirmed. Dates and budgets that are genuinely
ambiguous still require freelancer/client clarification.
