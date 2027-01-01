"""Rule-based analysis engine for client project requests.

Design rules (project principle: "No guess should become a project requirement"):

1. Only explicitly stated information is extracted. Nothing is inferred,
   summarised from world knowledge, or filled in.
2. Every extracted item carries an `evidence` phrase that is an *exact*
   substring of the submitted message. Evidence is never fabricated.
3. Categories with no stated information are reported as unspecified with
   ``evidence = None`` (unavailable), never with invented support.
4. Potential dependencies and conflicts are separated from confirmed
   requirements and clearly labelled for client confirmation.
5. The engine is deterministic: no LLM, no randomness.
"""

import difflib
import re

from app.schemas.analysis import (
    AnalysisResponse,
    CoverageReport,
    ConflictItem,
    DependencyItem,
    ProcessingStatus,
    ProjectOverview,
    RequirementItem,
    UnspecifiedItem,
    VagueExpression,
)

# --------------------------------------------------------------------------------------
# Text segmentation — every split piece remains an exact substring of the input.
# --------------------------------------------------------------------------------------

_ABBREVIATIONS = frozenset({
    "dr", "mr", "mrs", "ms", "prof", "sr", "jr", "st",
    "etc", "vs", "approx", "incl", "dept", "no", "fig",
    "e.g", "i.e", "p.s", "a.m", "p.m",
})

_KNOWN_DOT_SUFFIXES = frozenset({
    "js", "ts", "css", "html", "php", "py", "net", "io", "com", "org",
    "in", "co", "uk", "dev", "app", "ai", "gov", "edu", "json", "xml",
    "pdf", "png", "jpg", "jpeg", "svg", "csv", "zip",
})

_COMMA_IN_NUMBER = re.compile(r"(?<=\d),(?=\d{3}\b)")
_CLAUSE_SPLIT = re.compile(
    r";|[\u2014\u2013\n]+|(?<!clothes)\s+(?:and|or|but|plus|while|also|including|as\s+well\s+as)\s+|(?<!\d),(?!\d{3}\b)",
    re.IGNORECASE,
)


def _is_protected_dot(text: str, dot_index: int) -> bool:
    """Return True when the dot at `dot_index` does NOT end a sentence."""
    prev_char = text[dot_index - 1] if dot_index > 0 else ""
    next_char = text[dot_index + 1] if dot_index + 1 < len(text) else ""

    # Decimal values (2.5, 10.75), currency ($12.50), dotted dates (12.05.2026),
    # and version numbers (v1.2.3).
    if prev_char.isdigit() and next_char.isdigit():
        return True

    # URLs/domains/tech names like example.com, Next.js, file.pdf when there is
    # no whitespace after the dot.
    if next_char and not next_char.isspace():
        left_match = re.search(r"([A-Za-z0-9_-]+)$", text[:dot_index])
        right_match = re.match(r"([A-Za-z0-9_-]+)", text[dot_index + 1 :])
        if left_match and right_match:
            right_token = right_match.group(1).lower()
            left_token = left_match.group(1).lower()
            if (
                right_token in _KNOWN_DOT_SUFFIXES
                or left_token in {"e", "i", "p", "a", "www"}
                or "://" in text[max(0, dot_index - 20) : dot_index]
                or (len(left_token) == 1 and len(right_token) == 1)
            ):
                return True

    # Abbreviations like Dr., Mr., Mrs., etc., e.g., i.e., approx.
    abbr_match = re.search(r"([A-Za-z]+(?:\.[A-Za-z]+)?)$", text[:dot_index])
    if abbr_match and abbr_match.group(1).lower() in _ABBREVIATIONS:
        return True

    return False


def split_sentences(text: str) -> list[str]:
    """Split text into sentences while keeping dates, decimals, domains,
    version numbers, and common abbreviations intact. Every returned string
    is an exact substring of `text`."""
    sentences: list[str] = []
    start = 0
    length = len(text)

    for idx, ch in enumerate(text):
        if ch in "!?;\n":
            segment = text[start:idx].strip()
            if segment:
                sentences.append(segment)
            start = idx + 1
        elif ch == "." and not _is_protected_dot(text, idx):
            segment = text[start:idx].strip()
            if segment:
                sentences.append(segment)
            start = idx + 1

    tail = text[start:].strip()
    if tail:
        sentences.append(tail)
    return sentences


_RESPONSIBILITY_SIDE = re.compile(
    r"\b(?:client|customer|we|our|developer|developers|dev\s+team|agency|contractor)\b",
    re.I,
)
_RESPONSIBILITY_SEPARATOR = re.compile(
    r"\s*,\s*(?:while|whereas|but)\s+|\s+(?:while|whereas)\s+",
    re.I,
)


def _split_responsibility_sentence(sentence: str) -> list[str] | None:
    """Split one sentence assigning distinct duties to client and developer."""
    for match in _RESPONSIBILITY_SEPARATOR.finditer(sentence):
        left = sentence[: match.start()].strip()
        right = sentence[match.end() :].strip()
        if left and right and _RESPONSIBILITY_SIDE.search(left) and _RESPONSIBILITY_SIDE.search(right):
            return [left, right]
    return None


def split_clauses(sentence: str) -> list[str]:
    """Split a sentence into clauses without breaking numbers like 50,000.
    Every returned clause is an exact substring of `sentence`."""
    responsibility_parts = _split_responsibility_sentence(sentence)
    if responsibility_parts:
        return responsibility_parts
    # Financial and schedule qualifiers are a single semantic unit. Splitting
    # "between $8,000 and $12,000, with a pilot in Q3" at either conjunction
    # or comma loses the range and detaches its condition.
    if (
        re.search(r"\b(?:budget|cost|price|pricing|funding)\b", sentence, re.I)
        and (
            len(re.findall(r"(?:[£€₹$]|\bRs\.?)\s?\d[\d,]*(?:\.\d+)?", sentence, re.I)) >= 2
            or re.search(
                r"\b(?:budget|cost|price|pricing|funding)\b.*"
                r"\b(?:launch|pilot|delivery|deadline|timeline|quarter|q[1-4])\b",
                sentence,
                re.I,
            )
        )
    ):
        return [sentence.strip()]
    if re.search(
        r"\b(?:milestone|final testing|deployment should be completed|launch the platform)\b",
        sentence,
        re.IGNORECASE,
    ):
        return [sentence.strip()]
    # Coherent statements stay intact when splitting would remove the actor,
    # condition, object or list relationship. These guards are grammatical and
    # contextual rather than specific to one industry.
    if re.search(
        r"\b(?:student|faculty|administrator)\s+(?:module|members?)\b"
        r"|\b(?:desktop|tablet).*\bmobile\s+(?:phones?|devices?)\b"
        r"|\b(?:client|developer)\s+(?:will|must|should|handles?|manages?)\b"
        r"|\b(?:students?|administrators?)\s+should\b.*\b(?:classes?|accounts?|notifications?|payments?)\b"
        r"|\b(?:budget|cost)\b.*\b(?:if|when|included|increase)\b"
        r"|\b(?:they|customers?|users?|admins?|administrators?|clients?|developers?|"
        r"managers?|staff|technicians?|residents?|patients?|doctors?|teachers?|"
        r"students?|players?|coaches?|drivers?|merchants?|vendors?|agents?|members?)\s+"
        r"(?:should|must|can|could|may|might|will|shall|have\s+to|need\s+to)\b"
        r"|\b(?:support|supports|supported|available\s+in|language|languages|"
        r"multilingual|localis\w+|localiz\w+)\b[^.!?\n]*"
        r"\b[A-Z][A-Za-z-]*(?:\s*(?:,|and|or)\s*[A-Z][A-Za-z-]*)+\b"
        r"|\b(?:final\s+delivery|deliverables?)\b[^.!?\n]*"
        r"\b(?:source\s+code|documentation|manual|support|files?)\b",
        sentence,
        re.IGNORECASE,
    ):
        return [sentence.strip()]
    # Preserve actor/action relationships for other plural role nouns.
    if re.search(
        r"\b(?:the\s+)?[a-z][\w-]*(?:s|ers|ists|ees)\s+"
        r"(?:should|must|can|may|will)\s+[a-z]+",
        sentence,
        re.IGNORECASE,
    ):
        return [sentence.strip()]
    parts = [part.strip() for part in _CLAUSE_SPLIT.split(sentence) if part.strip()]
    return parts or [sentence]


# --------------------------------------------------------------------------------------
# Project type — normalised label + the exact text it was found in.
# Order matters: specific types are matched before the generic "website".
# --------------------------------------------------------------------------------------

_PROJECT_TYPES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bmobile\s?(?:apps?|applications?)\b|\bandroid\s?(?:apps?|applications?)\b|\bios\s?(?:apps?|applications?)\b", re.I), "Mobile application"),
    (re.compile(r"\bcollege\s+management\s+(?:system|software)\b", re.I), "College management system"),
    (re.compile(r"\b(?:hospital|doctor|medical)\s+(?:appointment|booking)\s+(?:system|app(?:lication)?)?\b", re.I), "Healthcare appointment system"),
    (re.compile(
        r"\bonline\s+learning\s+(?:platform|system)\b"
        r"|\blearning\s+management\s+system\b|\bLMS\b"
        r"|\be[\s-]?learning\s+(?:platform|system)?\b"
        r"|\bonline\s+education\s+(?:platform|system)\b"
        r"|\bonline\s+course\s+(?:platform|system)\b"
        r"|\bvirtual\s+learning\s+environment\b"
        r"|\beducation\s+portal\b",
        re.I,
    ), "Online learning platform"),
    (re.compile(r"\btask\s+management\s+(?:app(?:lication)?|system)\b", re.I), "Task management application"),
    (re.compile(r"\bfood\s+delivery\s+(?:app(?:lication)?|platform|system)\b", re.I), "Food delivery application"),
    (re.compile(r"\b(?:banking|finance|financial)\s+(?:management\s+)?(?:app(?:lication)?|system|platform)\b", re.I), "Finance management application"),
    (re.compile(r"\binventory\s+management\s+(?:app(?:lication)?|system|software)\b", re.I), "Inventory management system"),
    (re.compile(r"\breal\s+estate\s+(?:website|platform|portal)\b", re.I), "Real estate platform"),
    (re.compile(r"\bevent\s+management\s+(?:app(?:lication)?|system|platform)\b", re.I), "Event management application"),
    (re.compile(r"\bweb[\s-]?apps?\b|\bweb[\s-]?applications?\b", re.I), "Web application"),
    (re.compile(r"\blanding\s?pages?\b", re.I), "Landing page"),
    (re.compile(r"\be[\s-]?commerce\b|\bonline\s+stores?\b|\bonline\s+shops?\b|\bwebshops?\b", re.I), "E-commerce store"),
    (re.compile(r"\bmarketplaces?\b", re.I), "Marketplace"),
    (re.compile(r"\bportals?\b", re.I), "Web portal"),
    (re.compile(r"\bblogs?\b", re.I), "Blog"),
    (re.compile(r"\bportfolios?\b", re.I), "Portfolio"),
    (re.compile(r"\bdashboards?\b", re.I), "Dashboard"),
    (re.compile(r"\bforums?\b", re.I), "Forum"),
    (re.compile(r"\bwebsites?\b|\bweb\s+sites?\b", re.I), "Website"),
)

# Generic project framing is intentionally narrow: the noun must occur in a
# request verb context, so a feature such as "payment service" does not become
# the overall project type. This provides a useful type for unfamiliar domains
# without pretending to know their industry.
_GENERIC_PROJECT_TYPES: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(
            r"\b(?:build|create|develop|design|launch|need|want|require|looking\s+for)\b"
            r"[^.!?\n]{0,100}\bservice\b",
            re.I,
        ),
        "Digital service",
    ),
    (
        re.compile(
            r"\b(?:build|create|develop|design|launch|need|want|require|looking\s+for)\b"
            r"[^.!?\n]{0,100}\b(?:software|solution|product)\b",
            re.I,
        ),
        "Software solution",
    ),
)

# The explicit goal phrase is the strongest project-type signal. It captures
# the noun phrase the client says they want to build, before a platform,
# audience or component qualifier. This lets unfamiliar domains receive a
# faithful type label without adding an industry rule for every domain.
_EXPLICIT_GOAL_TYPE = re.compile(
    r"\b(?:(?:i|we)\s+)?(?:want|would\s+like|need)\s+(?:to\s+)?"
    r"(?:develop|build|create|launch|design|deliver)?\s*"
    r"(?:an|a|the)?\s*"
    r"(?P<type>.+?)"
    r"(?=\s+(?:for|with|that|which|to|and\s+(?:a|an|the|web|mobile|admin|customer|user))\b"
    r"|[.;\n]|$)"
    r"|\b(?:develop|build|create|launch|design|deliver|make)\s+"
    r"(?:an|a|the)\s+"
    r"(?P<type_imperative>.+?)"
    r"(?=\s+(?:for|with|that|which|to|and\s+(?:a|an|the|web|mobile|admin|customer|user))\b"
    r"|[.;\n]|$)",
    re.I,
)
_PROJECT_LABEL_PREFIXES = re.compile(
    r"^(?:a|an|the|comprehensive|complete|full|full-featured|fully-featured|"
    r"modern|new|custom|simple|basic|advanced|powerful|user-friendly|responsive)\s+",
    re.I,
)
# Generic artefact labels should not replace a more specific explicit noun
# phrase. For example, "construction reporting portal" remains that phrase
# rather than being collapsed to "Web portal".
_GENERIC_PROJECT_LABELS = frozenset({
    "Website",
    "Web application",
    "Mobile application",
    "Web portal",
    "Dashboard",
    "Forum",
    "Blog",
    "Portfolio",
    "Landing page",
    "Marketplace",
})


def _title_project_phrase(phrase: str) -> str:
    """Normalise an explicit project noun phrase without inventing a domain."""
    cleaned = phrase.strip(" .;,-")
    for _ in range(3):
        cleaned = _PROJECT_LABEL_PREFIXES.sub("", cleaned).strip()
    words: list[str] = []
    for word in re.split(r"(\s+|[-/])", cleaned):
        if not word or word.isspace():
            words.append(word)
        elif word in {"-", "/"}:
            words.append(word)
        elif word.isupper() and len(word) <= 5:
            words.append(word)
        else:
            words.append(word[0].upper() + word[1:])
    return "".join(words).strip()


def _explicit_goal_project_type(sentence: str) -> tuple[str, str] | None:
    match = _EXPLICIT_GOAL_TYPE.search(sentence)
    if not match:
        return None
    phrase = (match.groupdict().get("type") or match.groupdict().get("type_imperative") or "").strip(" .;,-")
    if len(phrase.split()) > 12:
        return None
    if not _TITLE_ARTIFACT.search(phrase) and not any(pattern.search(phrase) for pattern, _ in _PROJECT_TYPES):
        return None
    for pattern, label in _PROJECT_TYPES:
        if pattern.search(phrase):
            if label not in _GENERIC_PROJECT_LABELS:
                return label, sentence
            # Keep canonical artefact types for bare requests (e.g. "build a
            # website") and for phrases whose only modifier is a technology
            # name. Descriptive domain modifiers, however, identify the
            # client's primary objective rather than merely its interface.
            artefact_words = {
                "app", "application", "website", "site", "web", "portal",
                "dashboard", "forum", "blog", "portfolio", "platform",
                "marketplace", "page", "service",
            }
            meaningful = [
                token.casefold().strip(".,-")
                for token in re.findall(r"[A-Za-z0-9][A-Za-z0-9.-]*", phrase)
                if token.casefold().strip(".,-") not in artefact_words
                and token.casefold().strip(".,-") not in _TITLE_GENERIC_WORDS
                and token.casefold().strip(".,-") not in _TITLE_TECHNOLOGY_WORDS
            ]
            # Short modifiers usually describe a known interface variant
            # ("booking website", "fitness application", "client portal
            # website"), whereas a longer noun phrase is an unfamiliar
            # business objective worth preserving as the canonical identity.
            if len(meaningful) < 3:
                return label, sentence
            break
    descriptive_title = _generate_project_title(sentence, None)
    if descriptive_title != "Project request":
        return descriptive_title, sentence
    return _title_project_phrase(phrase), sentence


_TITLE_GOAL_START = re.compile(
    r"\b(?:(?:i|we)\s+)?(?:want|would\s+like|need)\s+(?:to\s+)?"
    r"(?:develop|build|create|launch|design|deliver|make)?\s*"
    r"(?:an|a|the)?\s*"
    r"|\b(?:develop|build|create|launch|design|deliver|make)\s+"
    r"(?:an|a|the)\s+",
    re.I,
)
_TITLE_ARTIFACT = re.compile(
    r"\b(?P<artifact>web[\s-]?application|mobile\s+application|management\s+system|"
    r"app(?:lication)?|website|web\s+site|platform|system|software|solution|portal|"
    r"service|store|marketplace|dashboard|forum|blog)\b",
    re.I,
)
_TITLE_AUDIENCE_OR_PLATFORM = re.compile(
    r"^(?:for\s+)?"
    r"(?:android|ios|iphone|ipad|web|mobile|desktop|tablet|windows|macos|"
    r"students?|faculty|teachers?|professors?|administrators?|admins?|"
    r"customers?|clients?|users?|consumers?|patients?|doctors?|nurses?|"
    r"parents?|players?|coaches?|residents?|technicians?|staff|employees?|"
    r"managers?|engineers?|workers?|vendors?|suppliers?|drivers?|merchants?|"
    r"agents?|members?|owners?|teams?|people|pet\s+owners?|site\s+engineers?|"
    r"planners?|mechanics?|service\s+advisors?|advisors?|college|university|school)\b",
    re.I,
)
_TITLE_GENERIC_WORDS = frozenset({
    "a", "an", "the", "our", "your", "their", "this", "that", "it",
    "comprehensive", "complete", "full", "modern", "new", "custom",
    "simple", "basic", "advanced", "powerful", "user", "friendly",
    "responsive", "based",
})
_TITLE_TECHNOLOGY_WORDS = frozenset({
    "react", "reactjs", "vue", "vuejs", "angular", "next", "nextjs", "nuxt",
    "svelte", "node", "nodejs", "express", "django", "flask", "fastapi",
    "spring", "rails", "laravel", "php", "python", "java", "kotlin", "swift",
    "flutter", "dart", "postgresql", "mysql", "sqlite", "mongodb", "redis",
    "docker", "kubernetes", "aws", "azure", "gcp", "firebase", "supabase",
    "graphql", "rest", "api",
})


def _clean_title_tokens(phrase: str, *, keep_online: bool = True) -> list[str]:
    tokens = re.findall(r"[A-Za-z0-9][A-Za-z0-9&.-]*", phrase)
    cleaned: list[str] = []
    for token in tokens:
        lower = token.casefold().replace(".", "")
        if lower in _TITLE_GENERIC_WORDS and not (keep_online and lower == "online"):
            continue
        if lower in _TITLE_TECHNOLOGY_WORDS:
            continue
        if lower in {"for", "with", "to", "on", "using"}:
            continue
        cleaned.append(token)
    return cleaned[-7:]


def _generate_project_title(message: str, project_type: str | None) -> str:
    """Create a concise title from the stated objective, never from a component."""
    first_sentence = split_sentences(message)[0] if split_sentences(message) else ""
    goal_sentence = next(
        (sentence for sentence in split_sentences(message) if _TITLE_GOAL_START.search(sentence)),
        first_sentence,
    )
    if goal_sentence:
        start = _TITLE_GOAL_START.search(goal_sentence)
        tail = goal_sentence[start.end():] if start else goal_sentence
        # Stop at a secondary feature/technology clause. The title only needs
        # the central product noun phrase.
        tail = re.split(r"\s+(?:with|that|which|including|featuring)\b", tail, maxsplit=1, flags=re.I)[0]
        # Remove audience/platform prepositional phrases such as
        # "for Android" or "for customers and staff", while retaining a domain
        # phrase such as "for our bakery".
        audience_match = re.search(r"\s+for\s+", tail, flags=re.I)
        if audience_match and _TITLE_AUDIENCE_OR_PLATFORM.search(tail[audience_match.start():].lstrip()):
            tail = tail[: audience_match.start()]
        artifact_matches = list(_TITLE_ARTIFACT.finditer(tail))
        if artifact_matches:
            artifact_match = artifact_matches[-1]
            before = tail[: artifact_match.start()].strip(" ,.-")
            artifact = artifact_match.group("artifact")
            after = tail[artifact_match.end():].strip(" ,.-")
            artifact_parts = artifact.split()
            artifact_head = artifact_parts[-1]
            artifact_modifiers = " ".join(artifact_parts[:-1])
            raw_modifier_words = [
                *_clean_title_tokens(before),
                *_clean_title_tokens(artifact_modifiers),
            ]
            platform_words = {"web", "mobile", "desktop", "tablet"}
            modifier_words = [word for word in raw_modifier_words if word.casefold() not in platform_words]
            domain_words: list[str] = []

            # A "for <domain>" phrase supplies the domain only when the product
            # noun phrase itself is generic (e.g. "website for a bakery"). If
            # the artefact already has domain modifiers, do not append a
            # redundant setting such as "clinic" to "hospital system".
            for_match = re.match(r"^for\s+(?:our|the|a|an)?\s*(?P<rest>.+)$", after, re.I)
            if for_match and not modifier_words and not _TITLE_AUDIENCE_OR_PLATFORM.search(after):
                domain_rest = re.split(
                    r"\s+(?:on|for|with|using|in|at)\b",
                    for_match.group("rest"),
                    maxsplit=1,
                    flags=re.I,
                )[0]
                domain_words = _clean_title_tokens(domain_rest, keep_online=False)[:3]
            head_lower = artifact_head.casefold()
            if head_lower in {"app", "application"}:
                platform = next(
                    (word for word in raw_modifier_words if word.casefold() in platform_words),
                    None,
                )
                artifact_title = f"{platform.title()} Application" if platform else "Application"
            elif head_lower in {"website", "site"}:
                artifact_title = "Website"
            else:
                artifact_title = artifact_head[0].upper() + artifact_head[1:]

            title_words = [*domain_words, *modifier_words, artifact_title]
            # Deduplicate adjacent/global repeated title tokens while preserving order.
            title_words = list(dict.fromkeys(title_words))
            if title_words:
                title = _title_project_phrase(" ".join(title_words))
                if len(title) <= 80:
                    return title

    if project_type:
        return project_type
    return "Project request"

# --------------------------------------------------------------------------------------
# Category patterns. A clause that matches any pattern of a category becomes one
# requirement for that category. Patterns only *recognise* stated text; they never
# generate it.
# --------------------------------------------------------------------------------------

_CATEGORY_PATTERNS: dict[str, tuple[re.Pattern[str], ...]] = {
    "project_type": tuple(pattern for pattern, _ in _PROJECT_TYPES),
    "pages_or_sections": (
        re.compile(r"\b\d{1,2}\s*(?:pages?|sections?|screens?|views?)\b", re.I),
        re.compile(
            r"\b(?:home|landing|about(?:\s+us)?|contact|pricing|portfolio|gallery|faq|team|careers|"
            r"news|events?|testimonials?|checkout|cart|login|sign[\s-]?up|register|dashboard|profile|"
            r"wishlist|blog|products?|services?)\s*(?:page|section|screen|view)\b",
            re.I,
        ),
        re.compile(r"\bpages?\s+(?:like|such as|including|named|called)\s+\w+", re.I),
        # Named interface surfaces are scope even when the client does not use
        # the word "page". The extraction stage records the exact component
        # phrase rather than treating a dashboard as the whole project type.
        re.compile(
            r"\b(?:web[- ]based\s+)?(?:admin\s+)?dashboard\b"
            r"|\badmin\s+(?:panel|console|portal)\b"
            r"|\bcontrol\s+panel\b",
            re.I,
        ),
    ),
    "features_and_functionality": (
        re.compile(r"\buser\s?login\b|\blogs?\s?in\b|\bregistration\b|\buser\s+accounts?\b|\bsign[\s-]?up\b|\bauthentication\b", re.I),
        re.compile(r"\bforms?\b", re.I),
        re.compile(r"\benquir(?:y|ies)\s+forms?\b", re.I),
        re.compile(r"\bsearch\b", re.I),
        re.compile(r"\bsearch\s+for\s+(?:products?|items?|orders?)\b", re.I),
        re.compile(r"\btrack(?:ing)?\s+(?:their\s+|customer\s+|user\s+)?orders?\b", re.I),
        re.compile(r"\b(?:shopping\s+)?cart\b|\bcheckout\b|\bpayments?\b|\bpayment\s+gateway\b|\bpaypal\b|\bstripe\b", re.I),
        re.compile(r"\b(?:appointment\s+)?booking(?:\s+system)?\b|\breservations?\b|\bscheduling\b", re.I),
        re.compile(r"\bnewsletters?\b", re.I),
        re.compile(r"\bcomments?\b|\breviews?\b|\bratings?\b", re.I),
        re.compile(r"\bchat\b|\bmessaging\b", re.I),
        re.compile(r"\bnotifications?\b", re.I),
        re.compile(r"\badmin\s+(?:panel|dashboard|area|portal)\b", re.I),
        re.compile(r"\banalytics?\b|\breporting\b", re.I),
        re.compile(r"\buploads?\b|\bdownloads?\b|\buploading\b|\bdownloading\b", re.I),
        re.compile(r"\bsocial\s+media\b|\bsocial\s+(?:icons?|links?|feeds?)\b", re.I),
        re.compile(r"\bgoogle\s+maps?\b|\bmaps?\b", re.I),
        re.compile(r"\bcalendar\b", re.I),
        re.compile(r"\bwishlist\b|\bfavourites?\b|\bfavorites?\b", re.I),
        re.compile(r"\bfilters?\b|\bsorting\b", re.I),
        re.compile(r"\buser\s+profiles?\b", re.I),
        re.compile(
            r"\bmulti[\s-]?language\b|\bmultilingual\b|\bmultiple\s+languages\b|\btranslations?\b"
            r"|\b(?:english|tamil)\s+and\s+(?:english|tamil)\b|\b(?:english|tamil)\s+languages?\b"
            # Generic language-list support: "support English, French and German".
            r"|\b(?:support|supports|available\s+in|localis\w+|localiz\w+)\b[^.!?\n]{0,100}"
            r"\b[A-Z][A-Za-z-]*(?:\s*(?:,|and|or)\s*[A-Z][A-Za-z-]*)+\b",
            re.I,
        ),
        re.compile(r"\bproduct\s+catalog(?:ue)?\b|\binventory\b", re.I),
        # Product/catalogue administration is functionality, not the client's
        # project budget. This covers prices/stock/accounts as managed objects.
        re.compile(
            r"\b(?:manage|administer|update|maintain|add|edit|remove|track|view|approve)\b"
            r"[^.!?\n]{0,100}\b(?:products?|prices?|pricing|stock|inventory|orders?|"
            r"customers?|accounts?|catalog(?:ue)?|categories?|budgets?|expenses?|invoices?|quotes?)\b"
            r"|\bproducts?\s*,\s*prices?\s*,\s*stock\b"
            r"|\bproduct\s+(?:prices?|catalog(?:ue)?|information|details?)\b",
            re.I,
        ),
        # Learning-platform modules. These remain feature requirements; they
        # never replace the overall project type.
        re.compile(
            r"\bstudent\s+(?:registration|login|profiles?|enrol(?:ment|lment)|browsing|progress|notifications?)\b"
            r"|\bcourse\s+(?:browsing|enrol(?:ment|lment)|creation|management|categories?)\b"
            r"|\b(?:recorded\s+)?lectures?\b|\bdownloadable\s+(?:materials?|resources?)\b"
            r"|\bassignments?\b|\bprogress\s+tracking\b|\blive\s+classes?\b"
            r"|\bdiscussion\s+forums?\b|\bnotifications?\b",
            re.I,
        ),
        re.compile(
            r"\bfaculty\s+(?:features?|tools?|module|portal)\b"
            r"|\blecture\s+(?:uploads?|uploading)\b|\bpdf\s+uploads?\b"
            r"|\bassignment\s+(?:creation|evaluation|grading)\b|\bmarks?\s+(?:publication|publishing)\b"
            r"|\bstudent\s+communication\b|\blive[-\s]?class\s+schedul(?:ing|e)\b"
            r"|\bparticipation\s+reports?\b",
            re.I,
        ),
        re.compile(
            r"\badministrator\s+(?:features?|tools?|module|portal)?\b|\buser\s+and\s+course\s+management\b"
            r"|\baccount\s+(?:activation|deactivation)\b|\bcourse\s+categories\b"
            r"|\btransaction\s+monitoring\b|\bmonthly\s+reports?\b",
            re.I,
        ),
        re.compile(
            r"\bsuccessful\s+payment\s+confirmation\b|\bfailed\s+payments?\b|\bpayment\s+failure\s+prevention\b"
            r"|\brefunds?\b|\bcourse\s+enrol(?:ment|lment)\s+rules?\b",
            re.I,
        ),
        re.compile(r"\bdelivery\b|\bdeliveries\b|\bdriver(?:s)?\b|\btracking\b", re.I),
        re.compile(r"\btransactions?\b|\baccounts?\b|\bpayments?\b", re.I),
        re.compile(r"\bexport(?:ing)?\b|\bimport(?:ing)?\b", re.I),
        re.compile(r"\bblog\b", re.I),
        re.compile(r"\bemails?\b", re.I),
        # Generic explicit actor/action language keeps unfamiliar domains
        # extractable without enumerating their nouns. The suffix rule catches
        # plural role nouns; the explicit list covers irregular role names.
        re.compile(
            r"\b(?:the\s+)?[a-z][\w-]*(?:s|ers|ists|ees)\s+"
            r"(?:should|must|can|may|will|shall|need\s+to|have\s+to)\s+[a-z]+"
            r"|\b(?:they|customers?|users?|admins?|administrators?|clients?|developers?|"
            r"managers?|staff|technicians?|residents?|patients?|doctors?|teachers?|"
            r"students?|players?|coaches?|drivers?|merchants?|vendors?|agents?|members?|"
            r"engineers?|planners?|mechanics?|advisors?|owners?)\s+"
            r"(?:should|must|can|could|may|might|will|shall|need\s+to|have\s+to)\b",
            re.I,
        ),
    ),
    "design_requirements": (
        re.compile(r"\bcolou?rs?\b|\bpalette\b", re.I),
        re.compile(r"\bfonts?\b|\btypography\b", re.I),
        re.compile(r"\blogo\b|\bbrand(?:ing)?\b", re.I),
        re.compile(r"\bstyles?\b|\bthemes?\b", re.I),
        re.compile(r"\blayouts?\b", re.I),
        re.compile(r"\bui\b|\bux\b", re.I),
        re.compile(r"\bdesign(?:ed|s)?\b", re.I),
        re.compile(r"\blook\s+and\s+feel\b", re.I),
        re.compile(r"\bminimal(?:ist)?\b", re.I),
        re.compile(r"\bdark\s+mode\b", re.I),
        re.compile(r"\banimations?\b", re.I),
        re.compile(r"\bvisuals?\b", re.I),
        re.compile(r"\bresponsive\s+design\b", re.I),
        re.compile(r"\bmodern\b|\bclean\b", re.I),
    ),
    "deadline_and_time_constraints": (
        re.compile(r"\basap\b|\bas\s+soon\s+as\s+possible\b", re.I),
        re.compile(r"\bno\s+(?:fixed\s+)?(?:deadline|urgency|rush)\b", re.I),
        re.compile(r"\btake\s+several\s+(?:weeks|months)\b", re.I),
        re.compile(r"\bdeadlines?\b|\bdue\b|\btimeline\b|\bschedule\b|\bduration\b", re.I),
        re.compile(r"\b(?:next|this|last)\s+(?:week|month|quarter|year)\b", re.I),
        re.compile(r"\b(?:in|within|after)\s+\d{1,3}\s*(?:days?|weeks?|months?|hours?)\b", re.I),
        re.compile(
            r"\b(?:\d{1,2}\s+)?(?:january|february|march|april|june|july|august|september|october|november|december)"
            r"(?:\s+\d{1,2})?(?:,?\s+\d{4})?\b",
            re.I,
        ),
        re.compile(r"\b\d{1,2}\s+may(?:\s+\d{4})?\b|\bmay\s+\d{1,2}(?:,?\s+\d{4})?\b", re.I),
        re.compile(r"\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b", re.I),
        re.compile(r"\b\d{1,2}[/-]\d{1,2}\b", re.I),
        re.compile(r"\bq[1-4]\s?(?:20\d{2})?\b", re.I),
        re.compile(r"\b(?:launch|go[\s-]?live|finish|complete|ready|deliver)\s+(?:by|before|in|on)\b", re.I),
        re.compile(r"\bend\s+of\s+(?:the\s+)?(?:day|week|month|year)\b", re.I),
    ),
    "budget_and_pricing": (
        re.compile(r"[\u00a3\u20ac\u20b9$]\s?\d[\d,]*(?:\.\d{1,2})?", re.I),
        re.compile(r"\bRs\.?\s?\d[\d,]*(?:\.\d{1,2})?", re.I),
        re.compile(r"\b\d[\d,]*(?:\.\d{1,2})?\s*(?:usd|eur|inr|gbp|dollars?|euros?|pounds?|rupees?)\b", re.I),
        re.compile(r"\bbudgets?\b|\bpricing\b|\bprice(?:s|d|tag)?\b|\bcosts?\b|\bcosting\b", re.I),
        re.compile(r"\bquotes?\b|\bpayment\s+(?:terms?|schedule|plan)\b|\bmilestones?\b|\bhourly\s+rates?\b|\bretainers?\b", re.I),
        re.compile(r"\bfunding\b|\bgrants?\b", re.I),
    ),
    "content_requirements": (
        re.compile(r"\bcontents?\b|\bcopy(?:writing)?\b|\btext\b|\bwording\b", re.I),
        re.compile(r"\bimages?\b|\bphotos?\b|\bpictures?\b|\bvideos?\b|\bgraphics?\b", re.I),
        re.compile(r"\bimage\s+galler(?:y|ies)\b", re.I),
        re.compile(r"\blogos?\b", re.I),
        re.compile(r"\bproduct\s+descriptions?\b|\bblog\s+posts?\b|\barticles?\b", re.I),
        re.compile(r"\bseo\b|\bkeywords?\b|\bmeta\s+tags?\b", re.I),
        re.compile(r"\btranslations?\b|\bproofread\w*\b|\bgrammar\b", re.I),
        re.compile(r"\bprovide\s+(?:the\s+)?(?:content|text|images|photos|copy)\b", re.I),
        re.compile(
            r"\b(?:recorded\s+lecture\s+videos?|pdf\s+(?:study\s+)?materials?|study\s+materials?|"
            r"existing\s+course\s+information)\b",
            re.I,
        ),
    ),
    "responsibilities": (
        re.compile(
            r"\bwe\s+(?:will|shall|can|are\s+(?:going|planning)\s+to|would\s+like\s+to|plan\s+to)\s+"
            r"(?:provide|supply|write|create|prepare|handle|manage|take\s+care\s+of|deliver|send|upload)\b",
            re.I,
        ),
        re.compile(r"\bwe\s+(?:need|want|expect|ask)\s+you\s+to\b", re.I),
        re.compile(r"\b(?:our\s+)?(?:client|customer)\s+(?:will|should|must|shall|provides?|supplies?)\b", re.I),
        re.compile(
            r"\byou\s+(?:will|shall|should|must|need\s+to|handle|take\s+care\s+of|provide|develop|build|design|manage|set\s+up)\b",
            re.I,
        ),
        re.compile(
            r"\b(?:developer|developers|dev\s+team|your\s+team|contractor|agency)\s+"
            r"(?:will|should|must|shall|handles?|manages?|performs?|completes?|does)\b",
            re.I,
        ),
        re.compile(r"\bresponsibilit(?:y|ies)\b", re.I),
        re.compile(r"\bplease\s+(?:provide|handle|build|create|develop|manage)\b", re.I),
    ),
    "technical_constraints": (
        re.compile(r"\bresponsive\b|\bcross[\s-]?browser\b", re.I),
        re.compile(r"\b(?:chrome|firefox|safari|edge|opera)\b", re.I),
        re.compile(r"\bios\b|\bandroid\b", re.I),
        re.compile(r"\bwordpress\b|\bshopify\b|\bsquarespace\b|\bwebflow\b|\bwix\b|\bdrupal\b|\bmagento\b", re.I),
        re.compile(
            r"\breact(?:\.js)?\b|\bvue(?:\.js)?\b|\bangular\b|\bnext\.?js\b|\bnode(?:\.js)?\b|"
            r"\bdjango\b|\bflask\b|\bfastapi\b|\bpython\b|\bphp\b|\blaravel\b",
            re.I,
        ),
        re.compile(r"\bhosting\b|\bservers?\b|\bssl\b", re.I),
        re.compile(r"\bgdpr\b|\bccpa\b|\baccessibility\b|\bwcag\b|\bcompliance\b", re.I),
        re.compile(r"\bdatabases?\b|\bapis?\b|\bintegrat(?:e|es|ed|ion)\b", re.I),
        re.compile(r"\bbrowsers?\b|\bcompatib(?:le|ility)\b", re.I),
        re.compile(r"\bmust\s+work\s+(?:on|with|in|under)\b", re.I),
        re.compile(r"\bexisting\s+(?:system|site|website|infrastructure|platform|codebase)\b", re.I),
        re.compile(r"\bframeworks?\b|\btech\s+stack\b", re.I),
        re.compile(r"\bJWT\b|\bJSON\s+Web\s+Token\b|\brole[\s-]?based\s+access\s+control\b|\bRBAC\b|\bDocker\b", re.I),
        re.compile(r"\b(?:desktop|tablet|mobile)\b|\bmobile\s+devices?\b", re.I),
        re.compile(
            r"\b\d[\d,]*\s+concurrent\s+users?\b|\bload(?:ing)?\s+(?:within|under|below|in)\s+\d+(?:\.\d+)?\s+seconds?\b"
            r"|\b\d+(?:\.\d+)?\s+seconds?\s+(?:dashboard|page|load(?:ing)?)\b",
            re.I,
        ),
    ),
    "other_deliverables": (
        re.compile(r"\bdeliverables?\b|\bfinal\s+delivery\b|\bdelivery\s+should\s+include\b", re.I),
        re.compile(r"\bhand[\s-]?over\b|\bhandoff\b", re.I),
        re.compile(
            r"\bsource\s+(?:code|files?)\b|\bdocumentation\b|\bdocs\b|\bdeployment\s+documentation\b|"
            r"\buser\s+manuals?\b|\btraining\b",
            re.I,
        ),
        re.compile(r"\bmaintenance(?:\s+support)?\b|\bbug[\s-]?fixing\s+support\b|\bonboarding\b", re.I),
        re.compile(r"\bdeploy(?:ment|ed|ing)?\b", re.I),
        re.compile(r"\bwireframes?\b|\bmockups?\b|\bprototypes?\b", re.I),
        re.compile(r"\btesting\b|\bqa\b|\bquality\s+assurance\b", re.I),
        re.compile(r"\bdemos?\b", re.I),
    ),
}

# --------------------------------------------------------------------------------------
# Vague expressions — the original wording is preserved verbatim.
# --------------------------------------------------------------------------------------

_VAGUE_EXPRESSIONS: tuple[tuple[re.Pattern[str], str], ...] = (
    # Design and appearance
    (re.compile(r"\bmodern\b", re.I), "“Modern” is subjective — confirm style references and the visual direction expected."),
    (re.compile(r"\bsimple\b", re.I), "“Simple” can mean minimal design or minimal scope — confirm the intended complexity."),
    (re.compile(r"\bnice\b", re.I), "“Nice” is subjective — confirm concrete visual or functional expectations."),
    (re.compile(r"\bgood\b", re.I), "“Good” has no measurable criteria — confirm what success looks like."),
    (re.compile(r"\bgreat\b", re.I), "“Great” is subjective — confirm measurable quality expectations."),
    (re.compile(r"\battractive\b|\beye[\s-]?catching\b", re.I), "“Attractive” is subjective — confirm visual references and success criteria."),
    (re.compile(r"\bprofessional(?:[\s-]?looking)?\b", re.I), "“Professional” depends on brand and industry — confirm brand guidelines and tone."),
    (re.compile(r"\bclean\b", re.I), "“Clean” is subjective — confirm layout density and visual references."),
    (re.compile(r"\belegant\b", re.I), "“Elegant” is subjective — confirm visual style references and typography preferences."),
    (re.compile(r"\bbeautiful\b", re.I), "“Beautiful” is subjective — confirm visual references or brand guidelines."),
    (re.compile(r"\blatest\b|\bcutting[\s-]?edge\b", re.I), "“Latest” / “cutting-edge” needs specifics — confirm which technologies or trends are expected."),
    # Usability
    (re.compile(r"\buser[\s-]?friendly\b", re.I), "“User-friendly” has no measurable criteria — confirm target users and usability expectations."),
    (re.compile(r"\beasy\s+to\s+use\b", re.I), "“Easy to use” needs measurable criteria — confirm target users and their key tasks."),
    (re.compile(r"\bintuitive\b", re.I), "“Intuitive” depends on the user — confirm who the users are and what they already know."),
    (re.compile(r"\bseamless\b", re.I), "“Seamless” has no measurable criteria — confirm which integrations or user flows must feel unified."),
    (re.compile(r"\bconvenient\b", re.I), "“Convenient” is subjective — confirm which user steps should be minimised."),
    (re.compile(r"\bsmooth\b", re.I), "“Smooth” is subjective — confirm performance or interaction expectations."),
    (re.compile(r"\baccessible\b", re.I), "“Accessible” needs a target standard (e.g. WCAG 2.1 AA) to be testable."),
    # Performance and quality
    (re.compile(r"\bfast\b", re.I), "“Fast” needs a measurable target — confirm acceptable performance and target devices."),
    (re.compile(r"\bhigh[\s-]?quality\b", re.I), "“High quality” needs measurable acceptance criteria — confirm testing and review standards."),
    (re.compile(r"\brobust\b", re.I), "“Robust” needs specifics — confirm reliability, error-handling, or uptime expectations."),
    (re.compile(r"\bscalable\b", re.I), "“Scalable” needs a horizon — confirm expected growth and timeframe."),
    (re.compile(r"\breliable\b", re.I), "“Reliable” needs a target — confirm uptime, backup, or recovery expectations."),
    (re.compile(r"\blightweight\b", re.I), "“Lightweight” needs a measurable target — confirm bundle size or resource limits."),
    (re.compile(r"\bsecure\b", re.I), "“Secure” is a stated objective but lacks measurable security requirements (e.g. auth, encryption, compliance)."),
    (re.compile(r"\befficient\b", re.I), "“Efficient” needs measurable criteria — confirm target speed, cost, or workflow goals."),
    (re.compile(r"\boptimized\b|\boptimised\b", re.I), "“Optimized” needs a target metric (SEO, load time, mobile, conversion)."),
    # Cost and time (context-sensitive for approximate qualifiers)
    (re.compile(r"\baffordable\b|\bcheap\b|\bbudget[\s-]?friendly\b", re.I), "This cost term is relative — confirm an explicit budget range."),
    (re.compile(r"\basap\b|\bas\s+soon\s+as\s+possible\b", re.I), "“ASAP” is not a date — confirm a concrete deadline."),
    (re.compile(r"\bsoon\b|\bshortly\b", re.I), "This timing word is not a firm date — confirm a concrete deadline."),
    (re.compile(r"\bflexible\b", re.I), "“Flexible” leaves budget or timeline open — confirm acceptable limits."),
    (re.compile(r"\baround\b|\broughly\b|\bapproximately\b", re.I), "This qualifier marks an approximate value — confirm whether it is a firm limit or an estimate."),
    (re.compile(r"\babout\b(?=\s+(?:[\u00a3\u20ac\u20b9$]|Rs\.?|\d))", re.I), "“About” before a figure marks an approximate value — confirm whether it is a firm limit or an estimate."),
    # Scope and completeness
    (re.compile(r"\ball\s+essential\s+features\b", re.I), "“All essential features” is undefined — list every required feature explicitly."),
    (re.compile(r"\bbasic\s+features\b", re.I), "“Basic features” is ambiguous — confirm the exact list of included features."),
    (re.compile(r"\bstandard\s+features\b", re.I), "“Standard features” is ambiguous — confirm the exact feature scope."),
    (re.compile(r"\beverything\s+required\b", re.I), "“Everything required” leaves scope open — confirm exact deliverables and features."),
    (re.compile(r"\bcomplete\s+solution\b", re.I), "“Complete solution” is broad — confirm exact modules and exclusions."),
    (re.compile(r"\bfull\s+functionality\b", re.I), "“Full functionality” is ambiguous — confirm every required workflow."),
    (re.compile(r"\bsimilar\s+to\b", re.I), "“Similar to” leaves scope open — confirm which exact features/layouts should match the reference."),
    (re.compile(r"\blike\b(?=\s+(?:amazon|uber|airbnb|netflix|spotify|instagram|shopify|a\s+blog|that|this)\b)", re.I), "Comparison wording (“like …”) needs exact scope — confirm which specific features are expected."),
    (re.compile(r"\bas\s+needed\b", re.I), "“As needed” leaves scope open — confirm boundaries and approval process."),
)

_MEASURABLE_PERF = re.compile(r"\b(?:within|under|less\s+than|below)\s+\d+(?:\.\d+)?\s*(?:s|sec|seconds?|ms|milliseconds?)\b", re.I)

# --------------------------------------------------------------------------------------
# Potential dependency rules — never treated as confirmed requirements.
# --------------------------------------------------------------------------------------

_DEPENDENCY_GROUPS: tuple[dict, ...] = (
    {
        "trigger": re.compile(
            r"\b(?:online\s+payments?|payment\s+gateway|checkout|stripe|paypal|shopping\s+cart|"
            r"\bupi\b|cash\s+on\s+delivery|\bcod\b|pay(?:ment)?\s+(?:through|via|with))\b",
            re.I,
        ),
        "category": "features_and_functionality",
        "items": (
            ("dep:payment-gateway", "Payment gateway account and integration details", "Payments require a merchant account, API keys, and supported payment methods to be confirmed.", "high"),
            ("dep:https-payment", "HTTPS / SSL and secure payment handling", "Accepting payments requires encrypted transport (HTTPS) and secure checkout handling.", "high"),
            ("dep:refund-policy", "Refund and cancellation policy", "Checkout flows usually require clear refund, return, and cancellation rules.", "medium"),
            ("dep:tax-shipping", "Tax and shipping configuration", "Online orders typically require tax rates, delivery regions, and shipping fee rules.", "medium"),
            ("dep:payment-failure", "Payment failure handling & order confirmation", "Users need clear handling for declined payments plus order confirmation notifications.", "medium"),
        ),
    },
    {
        "trigger": re.compile(r"\b(?:user\s?login|logs?\s?in|registration|user\s+accounts?|authentication|sign[\s-]?up)\b", re.I),
        "category": "features_and_functionality",
        "items": (
            ("dep:password-recovery", "Password recovery / reset flow", "User accounts typically require a secure password reset or recovery mechanism.", "high"),
            ("dep:session-security", "Session management and account security", "Login systems require session expiry, logout, and basic credential protection rules.", "high"),
            ("dep:account-privacy", "User data privacy and account deletion/management", "Storing user accounts raises privacy policy, consent, and account deletion decisions.", "medium"),
        ),
    },
    {
        "trigger": re.compile(r"\b(?:appointment\s+booking|booking(?:\s+system)?|reservations?|scheduling)\b", re.I),
        "category": "features_and_functionality",
        "items": (
            ("dep:availability", "Availability management rules", "Booking requires defining working hours, slot lengths, buffers, and blackout dates.", "medium"),
            ("dep:timezone", "Time-zone handling", "Scheduling across regions requires confirming which time zone slots are displayed and stored in.", "medium"),
            ("dep:booking-confirm", "Booking confirmation, cancellation, and rescheduling", "Users typically expect confirmation notifications and clear cancellation/reschedule rules.", "medium"),
        ),
    },
    {
        "trigger": re.compile(
            r"\b(?:multi[\s-]?language|multilingual|multiple\s+languages)\b"
            r"|\b(?:english|tamil)\s+and\s+(?:english|tamil)\b",
            re.I,
        ),
        "category": "content_requirements",
        "items": (
            ("dep:translation-owner", "Translation ownership and workflow", "Confirm which languages are required and who provides/approves translated copy.", "medium"),
            ("dep:locale-format", "Language selector and localized date/currency formats", "Multilingual sites need a switcher plus locale-specific date, number, and currency formatting.", "low"),
        ),
    },
    {
        "trigger": re.compile(
            r"\b(?:rtl|right-to-left|arabic|hebrew|persian|farsi|urdu)\b",
            re.I,
        ),
        "category": "technical_constraints",
        "items": (
            ("dep:rtl", "Right-to-left (RTL) layout support", "An RTL language or explicit RTL requirement needs layout mirroring, bidirectional text and component testing.", "medium"),
        ),
    },
    {
        "trigger": re.compile(r"\b(?:gdpr|ccpa|user\s+data\s+collection|personal\s+information)\b", re.I),
        "category": "technical_constraints",
        "items": (
            ("dep:consent", "Consent management and privacy policy", "Collecting personal data usually requires explicit consent notices and an approved privacy policy.", "high"),
            ("dep:data-lifecycle", "Data retention, deletion, and access controls", "Privacy compliance requires confirming retention periods, deletion requests, and access permissions.", "medium"),
        ),
    },
    {
        "trigger": re.compile(
            r"\b(?:product\s+catalog(?:ue)?|online\s+stores?|online\s+shops?|e[\s-]?commerce|"
            r"inventory|stock\s+availability|add\s+items?\s+to\s+(?:their\s+)?cart|"
            r"products?[^.!?\n]{0,80}(?:cart|orders?|prices?|stock|catalog(?:ue)?|grocery|shop|purchase))\b",
            re.I,
        ),
        "category": "features_and_functionality",
        "items": (
            ("dep:stock-management", "Product inventory and stock management", "Product catalogues need a confirmed source of truth for stock counts, availability and updates.", "medium"),
            ("dep:product-variants", "Product variations (size, colour, pricing tiers)", "Confirm whether products have variants/options or are single-SKU items.", "medium"),
        ),
    },
    {
        "trigger": re.compile(
            r"\b(?:track(?:ing)?\s+(?:their\s+|customer\s+|user\s+)?orders?|order\s+tracking|"
            r"order\s+status|delivery\s+status)\b",
            re.I,
        ),
        "category": "features_and_functionality",
        "items": (
            ("dep:order-tracking", "Order-tracking status model and updates", "Order tracking needs defined statuses, update events, order identifiers and the interface or notifications used to communicate changes.", "medium"),
        ),
    },
    {
        "trigger": re.compile(r"\b(?:live\s+online\s+classes?|live\s+classes?|video\s+conferenc(?:e|ing)|class\s+schedul(?:ing|e))\b", re.I),
        "category": "features_and_functionality",
        "items": (
            ("dep:video-conferencing", "Video-conferencing provider and class access", "Live classes require a conferencing provider, participant access rules, and recording/attendance decisions.", "high"),
        ),
    },
    {
        "trigger": re.compile(r"\b(?:recorded\s+video\s+lectures?|video\s+lectures?|lecture\s+videos?)\b", re.I),
        "category": "features_and_functionality",
        "items": (
            ("dep:video-hosting", "Video hosting, storage and delivery", "Recorded lectures require a storage/delivery approach, access control and bandwidth planning.", "high"),
        ),
    },
    {
        "trigger": re.compile(r"\bnotifications?\b", re.I),
        "category": "features_and_functionality",
        "items": (
            ("dep:notification-channel", "Notification channels and delivery provider", "Notifications require confirming in-app, email, SMS or push channels and their delivery provider.", "medium"),
        ),
    },
    {
        "trigger": re.compile(r"\b(?:\d[\d,]*\s+concurrent\s+users?|load(?:ing)?\s+(?:within|under|below|in)\s+\d+(?:\.\d+)?\s+seconds?)\b", re.I),
        "category": "technical_constraints",
        "items": (
            ("dep:performance-testing", "Load and performance testing conditions", "A concurrency or response-time target requires agreed test data, environment and acceptance measurements.", "high"),
        ),
    },
)

# --------------------------------------------------------------------------------------
# Conflict detection patterns (high-precision, conservative rules).
# --------------------------------------------------------------------------------------

_URGENT_TIME = re.compile(r"\basap\b|\bas\s+soon\s+as\s+possible\b|\burgent(?:ly)?\b|\bimmediately\b", re.I)
_NO_URGENCY = re.compile(r"\bno\s+(?:fixed\s+)?(?:deadline|urgency|rush)\b|\btake\s+several\s+(?:weeks|months)\b|\bno\s+hurry\b", re.I)
_EXPLICIT_DATE = re.compile(
    r"\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b"
    r"|\b\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{4})?\b"
    r"|\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:,?\s+\d{4})?\b",
    re.I,
)
_CURRENCY_AMOUNT = re.compile(r"(?:[\u00a3\u20ac\u20b9$]|\bRs\.?)\s?\d[\d,]*(?:\.\d{1,2})?", re.I)
_SIMPLE_SCOPE = re.compile(r"\bsimple\b|\bonly\s+basic\b|\bminimal(?:ist)?\s+(?:features|scope|functionality)\b", re.I)
_COMPLEX_SCOPE = re.compile(r"\badvanced\s+modules?\b|\bcomplex\s+features?\b|\benterprise\b|\bfull\s+e[\s-]?commerce\b", re.I)
_CLIENT_PROVIDES_CONTENT = re.compile(r"\b(?:we|client|customer)\s+(?:will|shall)\s+(?:provide|supply|prepare|write)\s+(?:all\s+)?(?:the\s+)?(?:website\s+)?(?:content|copy|text|photos|images)\b", re.I)
_DEV_CREATES_CONTENT = re.compile(r"\b(?:you|developer|agency|team)\s+(?:will|must|shall|should)\s+(?:create|prepare|write|provide)\s+(?:all\s+)?(?:the\s+)?(?:website\s+)?(?:content|copy|text|photos|images)\b", re.I)
_CLIENT_HANDLES_HOSTING = re.compile(r"\b(?:we|client|customer)\s+(?:will|shall)\s+(?:handle|manage|provide)\s+(?:the\s+)?hosting\b", re.I)
_DEV_HANDLES_HOSTING = re.compile(r"\b(?:you|developer|agency|team)\s+(?:will|must|shall|should)\s+(?:handle|manage|provide|set\s+up)\s+(?:the\s+)?hosting\b", re.I)

# --------------------------------------------------------------------------------------
# Unspecified-category notes.
# --------------------------------------------------------------------------------------

_UNSPECIFIED_NOTES: dict[str, str] = {
    "project_type": "No project type (e.g. website, app, store) was stated.",
    "pages_or_sections": "No pages, sections or screens were stated.",
    "features_and_functionality": "No features or functionality were stated.",
    "design_requirements": "No design or visual requirements were stated.",
    "deadline_and_time_constraints": "No deadline or time constraint was stated.",
    "budget_and_pricing": "No budget or pricing information was stated.",
    "content_requirements": "No content requirements were stated.",
    "responsibilities": "No responsibilities for the client or the developer were stated.",
    "technical_constraints": "No technical constraints were stated.",
    "other_deliverables": "No additional deliverables were stated.",
}


# --------------------------------------------------------------------------------------
# Pipeline steps
# --------------------------------------------------------------------------------------

_INTERFACE_COMPONENT = re.compile(
    r"\b(?:web[- ]based\s+)?(?:admin\s+)?dashboard\b"
    r"|\badmin\s+(?:panel|console|portal)\b"
    r"|\bcontrol\s+panel\b",
    re.I,
)


def _extract_interface_components(message: str) -> list[RequirementItem]:
    """Extract named UI components without promoting one to the project type."""
    items: list[RequirementItem] = []
    seen: set[tuple[str, str]] = set()
    for sentence in split_sentences(message):
        for match in _INTERFACE_COMPONENT.finditer(sentence):
            phrase = match.group(0).strip()
            key = (phrase.casefold(), sentence.casefold())
            if key in seen:
                continue
            seen.add(key)
            items.append(
                RequirementItem(
                    category="pages_or_sections",
                    categories=["pages_or_sections", "features_and_functionality"],
                    requirement=phrase,
                    evidence=sentence,
                )
            )
    return items


def _extract_requirements(message: str) -> list[RequirementItem]:
    """Return every clause that explicitly matches a category pattern.

    `requirement` is the exact clause, `evidence` the exact sentence that
    contains it — both are substrings of `message`.
    """
    items: list[RequirementItem] = []
    seen: set[tuple[str, str]] = set()

    project_type, project_type_evidence = _project_type(message)
    if project_type and project_type_evidence:
        items.append(
            RequirementItem(
                category="project_type",
                categories=["project_type"],
                requirement=project_type_evidence,
                evidence=project_type_evidence,
            )
        )
    items.extend(_extract_interface_components(message))

    for sentence in split_sentences(message):
        # A milestone sentence is one coherent schedule requirement. Splitting
        # on every "and" turns "backend and database implementation by 5 Feb"
        # into misleading fragments.
        for clause in split_clauses(sentence):
            matching_categories = [
                category
                for category, patterns in _CATEGORY_PATTERNS.items()
                if category != "project_type"
                and any(pattern.search(clause) for pattern in patterns)
            ]
            category = _choose_category(clause, matching_categories)
            if not category:
                continue
            # The primary project sentence already carries the project type and
            # its evidence. Do not create a second whole-sentence technical
            # record merely because the target platform appears in that title.
            # Concrete components and later stack sentences are extracted on
            # their own terms.
            if (
                project_type_evidence
                and sentence == project_type_evidence
                and category in {"technical_constraints", "features_and_functionality"}
                and _TITLE_GOAL_START.search(clause)
                and not re.search(r"\b(?:with|including|such\s+as|e\.g\.)\b", clause, re.I)
            ):
                # A goal noun phrase such as "need a pet grooming booking app"
                # describes the project itself. Domain words inside that title
                # must not create a second feature/technical record unless the
                # clause also introduces an explicit component or capability.
                continue
            if (
                category == "technical_constraints"
                and project_type_evidence
                and sentence == project_type_evidence
                and clause == sentence
            ):
                continue
            # A clause is one requirement. Category precedence prevents one
            # phrase such as "milestone ... by <date>" from being duplicated
            # into budget, technical and design records.
            key = (category, clause.casefold())
            if key in seen:
                continue
            seen.add(key)
            items.append(
                RequirementItem(
                    category=category,
                    categories=_refine_category_tags(clause, category, matching_categories),
                    requirement=clause,
                    evidence=sentence,
                )
            )
    return _deduplicate_requirements(_attach_source_metadata(items, message), message)


_STOPWORDS = frozenset({
    "a", "an", "and", "are", "be", "can", "for", "from", "has", "have",
    "in", "include", "includes", "must", "of", "on", "or", "required",
    "should", "system", "the", "their", "this", "to", "user", "users",
    "application", "with", "will",
})


def _canonical_tokens(text: str) -> set[str]:
    return {
        token for token in re.findall(r"[a-z0-9]+", text.casefold())
        if token not in _STOPWORDS
    }


def _value_tokens(text: str) -> set[str]:
    return {
        token.casefold()
        for token in re.findall(
            r"(?:₹|rs\.?|[$€£])\s?[\d,]+(?:\.\d+)?"
            r"|\b\d+(?:[./-]\d+){1,3}\b|\b\d+\b",
            text,
            re.I,
        )
    }


def _attach_source_metadata(items: list[RequirementItem], message: str) -> list[RequirementItem]:
    """Attach exact quote collections and deterministic source offsets."""
    return [
        item.model_copy(
            update={
                "evidence_quotes": [item.evidence],
                "source_start": message.find(item.evidence),
                "source_end": (
                    message.find(item.evidence) + len(item.evidence)
                    if message.find(item.evidence) >= 0
                    else None
                ),
            }
        )
        for item in items
    ]


def _deduplicate_requirements(
    items: list[RequirementItem], message: str
) -> list[RequirementItem]:
    """Merge only equivalent same-category candidates.

    Different values, dates, conditions or actors are deliberately kept
    separate. Merged records retain every distinct exact evidence quote.
    """
    result: list[RequirementItem] = []
    for item in items:
        merged = False
        current_tokens = _canonical_tokens(item.requirement)
        current_values = _value_tokens(item.requirement)
        for index, existing in enumerate(result):
            if item.category != existing.category:
                continue
            existing_tokens = _canonical_tokens(existing.requirement)
            if current_values != _value_tokens(existing.requirement):
                continue
            similarity = difflib.SequenceMatcher(
                None,
                " ".join(sorted(current_tokens)),
                " ".join(sorted(existing_tokens)),
            ).ratio()
            subset = bool(current_tokens) and (
                current_tokens <= existing_tokens or existing_tokens <= current_tokens
            )
            if similarity < 0.9 and not subset:
                continue
            quotes = list(dict.fromkeys(existing.evidence_quotes + item.evidence_quotes))
            tags = list(dict.fromkeys(existing.categories + item.categories))
            result[index] = existing.model_copy(
                update={
                    "categories": tags,
                    "evidence_quotes": quotes,
                    "source_start": min(
                        value for value in (existing.source_start, item.source_start)
                        if value is not None
                    ) if existing.source_start is not None or item.source_start is not None else None,
                }
            )
            merged = True
            break
        if not merged:
            result.append(item)
    return result


_CATEGORY_PRECEDENCE = (
    "project_type",
    "budget_and_pricing",
    "deadline_and_time_constraints",
    "responsibilities",
    "other_deliverables",
    "technical_constraints",
    "pages_or_sections",
    "content_requirements",
    "features_and_functionality",
    "design_requirements",
)


def _refine_category_tags(clause: str, primary: str, categories: list[str]) -> list[str]:
    """Remove keyword-only secondary tags that contradict the primary meaning."""
    tags = list(dict.fromkeys(categories))
    lower = clause.lower()

    if primary == "features_and_functionality" and "budget_and_pricing" in tags:
        product_data = bool(re.search(
            r"\b(?:products?|prices?|stock|inventory|catalog(?:ue)?|orders?|customer\s+accounts?|"
            r"budgets?|expenses?|invoices?|quotes?)\b",
            lower,
        ))
        project_budget = bool(re.search(
            r"\b(?:budget|project\s+cost|total\s+cost|quote|estimate)\b"
            r"|(?:[£€₹$]|\bRs\.?)\s?\d",
            lower,
        ))
        if product_data and not project_budget:
            tags.remove("budget_and_pricing")

    if primary == "responsibilities" and "other_deliverables" in tags:
        artifact = bool(re.search(
            r"\b(?:source\s+code|source\s+files?|documentation|manual|deliverable|handover)\b",
            lower,
        ))
        if not artifact:
            tags.remove("other_deliverables")

    if primary == "technical_constraints" and "pages_or_sections" in tags:
        # A stack mention such as "React for the admin dashboard" is technical;
        # the dashboard itself has its own component requirement.
        tags.remove("pages_or_sections")

    if primary == "other_deliverables" and "features_and_functionality" in tags:
        delivery_package = bool(re.search(
            r"\b(?:final\s+delivery|source\s+code|documentation|bug[\s-]?fixing\s+support)\b",
            lower,
        ))
        if delivery_package:
            tags.remove("features_and_functionality")

    return tags


def _choose_category(clause: str, categories: list[str]) -> str | None:
    """Choose one stable category for a clause that matched several rules.

    The response schema intentionally keeps one category per requirement. This
    precedence preserves the most decision-relevant interpretation without
    emitting duplicate copies of the same source phrase.
    """
    if not categories:
        return None
    lower = clause.lower()
    if re.search(r"\b(?:student|faculty|administrator)\s+(?:module|members?)\b", lower):
        if "features_and_functionality" in categories:
            return "features_and_functionality"
    if (
        "features_and_functionality" in categories
        and not re.search(
            r"\b(?:\d{1,2}\s+\w+\s+\d{4}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|within\s+\d+|launch\s+by|milestone)\b",
            lower,
        )
        and re.search(r"\b(?:students?|faculty|live\s+classes?|discussion|notifications?)\b", lower)
    ):
        return "features_and_functionality"
    # Product/catalogue prices are managed business data/functionality. Only
    # project cost/budget language or an explicit monetary amount makes a
    # clause a budget requirement.
    if (
        "features_and_functionality" in categories
        and "budget_and_pricing" in categories
        and re.search(
            r"\b(?:products?|prices?|stock|inventory|catalog(?:ue)?|orders?|customer\s+accounts?|"
            r"budgets?|expenses?|invoices?|quotes?)\b",
            lower,
        )
        and not re.search(
            r"\b(?:budget|project\s+cost|total\s+cost|quote|estimate)\b"
            r"|(?:[£€₹$]|\bRs\.?)\s?\d",
            lower,
        )
    ):
        return "features_and_functionality"
    if (
        "other_deliverables" in categories
        and re.search(
            r"\b(?:source\s+code|source\s+files?|deployment\s+documentation|technical\s+documentation|"
            r"final\s+delivery|bug[\s-]?fixing\s+support)\b",
            lower,
        )
    ):
        return "other_deliverables"
    if re.search(r"\b(?:client|developer)\s+(?:will|must|should|handles?|manages?)\b", lower):
        if re.search(
            r"\b(?:source\s+code|documentation|deployment\s+instructions?|maintenance\s+support)\b",
            lower,
        ) and "other_deliverables" in categories:
            return "other_deliverables"
        if "responsibilities" in categories:
            return "responsibilities"
    if re.search(r"\b(?:budget|cost)\b", lower) and "budget_and_pricing" in categories:
        return "budget_and_pricing"
    if (
        "technical_constraints" in categories
        and re.search(
            r"\b(?:docker|concurrent\s+users?|load\s+within|load\s+under|dashboard\s+should\s+load|"
            r"\b\d+(?:\.\d+)?\s+seconds?)\b",
            lower,
        )
    ):
        return "technical_constraints"
    if "milestone" in lower or re.search(r"\b(?:launch|complete|completion|deliver)\b.*\b(?:by|before|on)\b", lower):
        if "deadline_and_time_constraints" in categories:
            return "deadline_and_time_constraints"
    for category in _CATEGORY_PRECEDENCE:
        if category in categories:
            return category
    return categories[0]


def _detect_vague_expressions(message: str) -> list[VagueExpression]:
    """Find known vague expressions, preserving the wording as written."""
    found: list[VagueExpression] = []
    seen: set[str] = set()

    for sentence in split_sentences(message):
        has_measurable_perf = bool(_MEASURABLE_PERF.search(sentence))
        for pattern, reason in _VAGUE_EXPRESSIONS:
            match = pattern.search(sentence)
            if not match:
                continue
            key = match.group(0).lower()
            # Device coverage is explicit when "accessible" describes
            # desktop/tablet/mobile support; it is not an accessibility
            # standard ambiguity.
            if key == "accessible" and re.search(
                r"\b(?:desktop|tablet|mobile|phone|device)s?\b", sentence, re.I
            ):
                continue
            # "Flexible by up to two weeks" already supplies an explicit
            # tolerance and should not generate a generic flexible question.
            if key == "flexible" and re.search(
                r"\b(?:deadline|launch|date|timeline)\b.*\bup\s+to\s+\w+\s+weeks?\b",
                sentence,
                re.I,
            ):
                continue
            # If the sentence already supplies a measurable load-time target
            # (e.g. "within 2 seconds"), don't falsely flag "fast".
            if key == "fast" and has_measurable_perf:
                continue
            if key in seen:
                continue
            seen.add(key)
            found.append(
                VagueExpression(expression=match.group(0), reason=reason, evidence=sentence)
            )
    return found


def _detect_dependencies(message: str, project_type: str | None = None) -> list[DependencyItem]:
    """Identify potential project dependencies triggered by explicit wording.

    These are NEVER confirmed requirements — they are clearly labelled as
    "Potential Dependencies — To Be Confirmed" and carry exact evidence.
    """
    found: list[DependencyItem] = []
    seen_ids: set[str] = set()

    for sentence in split_sentences(message):
        for group in _DEPENDENCY_GROUPS:
            match = group["trigger"].search(sentence)
            if not match:
                continue
            trigger_text = match.group(0)
            for dep_id, dep_title, dep_reason, priority in group["items"]:
                # Shipping/tax is an online-commerce concern, not a generic
                # payment dependency for learning, booking or internal apps.
                if dep_id == "dep:tax-shipping" and project_type != "E-commerce store":
                    continue
                if dep_id in seen_ids:
                    continue
                seen_ids.add(dep_id)
                found.append(
                    DependencyItem(
                        id=dep_id,
                        category=group["category"],
                        trigger=trigger_text,
                        dependency=dep_title,
                        reason=dep_reason,
                        evidence=sentence,
                        priority=priority,
                    )
                )
    return found


def _normalise_money(raw: str) -> str:
    return re.sub(r"\s+", "", raw.lower().replace(",", ""))


_BUDGET_RANGE_CUE = re.compile(
    r"\b(?:between|from|range|min(?:imum)?|max(?:imum)?|up\s+to|starting\s+at)\b",
    re.I,
)
_BUDGET_JOIN_RANGE = re.compile(
    r"(?:[\u00a3\u20ac\u20b9$]|\bRs\.?)\s?\d[\d,]*(?:\.\d{1,2})?\s*(?:-|–|—|to|or)\s*(?:[\u00a3\u20ac\u20b9$]|\bRs\.?)\s?\d[\d,]*(?:\.\d{1,2})?",
    re.I,
)
_ALTERNATIVE_BUDGET_CONTEXT = re.compile(
    r"\b(?:if|when|with|include|including|optional|option|"
    r"upgrade|increase|additional|depending\s+on)\b",
    re.I,
)
_MILESTONE_LABEL = re.compile(
    r"\b(phase\s*\d+|milestone\s*\d+|design|wireframes?|mockups?|prototype|beta|mvp|draft|review|testing|qa|content|discovery)\b",
    re.I,
)
_PREFERRED_DEADLINE = re.compile(
    r"\b(?:ideally|preferably|preferred|target|hoping\s+for|would\s+like)\b",
    re.I,
)


def _date_context_label(sentence: str, pos: int) -> str | None:
    """Return a distinct milestone label occurring near `pos`, if any."""
    prefix = sentence[max(0, pos - 40) : pos]
    matches = list(_MILESTONE_LABEL.finditer(prefix))
    if not matches:
        return None
    return re.sub(r"\s+", " ", matches[-1].group(1).lower()).strip()


def _detect_conflicts(
    message: str, requirements: list[RequirementItem]
) -> list[ConflictItem]:
    """Detect high-confidence contradictions or incompatibilities.

    Both sides are preserved verbatim as exact substrings of `message`.
    Neither side is chosen automatically. Budget ranges (e.g. "between ₹20,000
    and ₹50,000"), distinct milestones (e.g. "design by X, final launch by Y"),
    and preferred-vs-hard deadlines are intentionally NOT treated as conflicts.
    """
    conflicts: list[ConflictItem] = []
    sentences = split_sentences(message)
    seen_ids: set[str] = set()

    def add(conflict: ConflictItem) -> None:
        if conflict.id not in seen_ids:
            seen_ids.add(conflict.id)
            conflicts.append(conflict)

    # 1. Deadline urgency conflict (ASAP vs no fixed deadline / no urgency)
    urgent_match = next(((s, m.group(0)) for s in sentences if (m := _URGENT_TIME.search(s))), None)
    relaxed_match = next(((s, m.group(0)) for s in sentences if (m := _NO_URGENCY.search(s))), None)
    if urgent_match and relaxed_match:
        add(
            ConflictItem(
                id="conflict:deadline-urgency",
                category="deadline",
                statement_a=urgent_match[1],
                statement_b=relaxed_match[1],
                evidence_a=urgent_match[0],
                evidence_b=relaxed_match[0],
                explanation="The request asks for urgent delivery while also stating there is no fixed deadline or urgency.",
                resolution_question="Is this project urgent (with a firm target date), or is the timeline flexible?",
                priority="high",
            )
        )

    # 2. Conflicting explicit completion dates (ignoring distinct milestones
    #    and preferred-vs-hard deadline pairs).
    date_hits: list[tuple[str, str, str | None, bool]] = []
    seen_dates: set[str] = set()
    for sentence in sentences:
        if not any(kw in sentence.lower() for kw in ("deadline", "due", "launch", "complete", "ready", "deliver", "finish", "by ")):
            continue
        is_preferred = bool(_PREFERRED_DEADLINE.search(sentence))
        for match in _EXPLICIT_DATE.finditer(sentence):
            token = match.group(0)
            norm = re.sub(r"\s+", " ", token.lower()).strip()
            if norm not in seen_dates:
                seen_dates.add(norm)
                label = _date_context_label(sentence, match.start())
                date_hits.append((sentence, token, label, is_preferred))
    if len(date_hits) >= 2:
        a, b = date_hits[0], date_hits[1]
        distinct_milestones = (a[2] or b[2]) and (a[2] != b[2])
        preferred_vs_firm = a[3] != b[3]
        if not distinct_milestones and not preferred_vs_firm:
            add(
                ConflictItem(
                    id="conflict:multiple-dates",
                    category="date",
                    statement_a=a[1],
                    statement_b=b[1],
                    evidence_a=a[0],
                    evidence_b=b[0],
                    explanation="Multiple distinct dates appear for delivery/milestones — confirm whether they represent separate milestones or a contradiction.",
                    resolution_question=f"Which date is the final completion deadline: “{a[1]}” or “{b[1]}” (or are they separate milestones)?",
                    priority="high",
                )
            )

    # 3. Conflicting explicit budget figures (ignoring explicit ranges and
    #    alternative figures joined by "-", "to", "or", or "between/from").
    budget_hits: list[tuple[str, str]] = []
    seen_amounts: set[str] = set()
    for sentence in sentences:
        low = sentence.lower()
        if "budget" not in low and "cost" not in low and "price" not in low:
            continue
        amounts = list(_CURRENCY_AMOUNT.finditer(sentence))
        if len(amounts) >= 2 and (_BUDGET_RANGE_CUE.search(sentence) or _BUDGET_JOIN_RANGE.search(sentence)):
            continue
        for match in amounts:
            token = match.group(0)
            norm = _normalise_money(token)
            if norm not in seen_amounts:
                seen_amounts.add(norm)
                budget_hits.append((sentence, token))
    # Different figures can describe deliberate scope/options rather than a
    # contradiction: e.g. "₹30,000 for the basic site; if we include advanced
    # features, we can increase the budget to ₹50,000." Preserve both values
    # and let the clarification engine ask which scenario is intended.
    alternative_budget_scenarios = (
        len({sentence for sentence, _ in budget_hits}) > 1
        and any(_ALTERNATIVE_BUDGET_CONTEXT.search(sentence) for sentence, _ in budget_hits)
    )
    if len(budget_hits) >= 2 and not alternative_budget_scenarios:
        add(
            ConflictItem(
                id="conflict:multiple-budgets",
                category="budget",
                statement_a=budget_hits[0][1],
                statement_b=budget_hits[1][1],
                evidence_a=budget_hits[0][0],
                evidence_b=budget_hits[1][0],
                explanation="Two different budget figures are stated in the request — confirm which figure applies or whether they define a range.",
                resolution_question=f"Which budget figure should we plan around: “{budget_hits[0][1]}” or “{budget_hits[1][1]}” (or is this a min–max range)?",
                priority="high",
            )
        )

    # 4. Responsibility conflicts (content / hosting)
    client_content = next(((s, m.group(0)) for s in sentences if (m := _CLIENT_PROVIDES_CONTENT.search(s))), None)
    dev_content = next(((s, m.group(0)) for s in sentences if (m := _DEV_CREATES_CONTENT.search(s))), None)
    if client_content and dev_content:
        add(
            ConflictItem(
                id="conflict:content-responsibility",
                category="responsibilities",
                statement_a=client_content[1],
                statement_b=dev_content[1],
                evidence_a=client_content[0],
                evidence_b=dev_content[0],
                explanation="Both the client and the developer are stated as responsible for providing/creating website content.",
                resolution_question="Who is responsible for providing and preparing the content (text, images, copy) — the client, the developer, or shared?",
                priority="high",
            )
        )

    client_hosting = next(((s, m.group(0)) for s in sentences if (m := _CLIENT_HANDLES_HOSTING.search(s))), None)
    dev_hosting = next(((s, m.group(0)) for s in sentences if (m := _DEV_HANDLES_HOSTING.search(s))), None)
    if client_hosting and dev_hosting:
        add(
            ConflictItem(
                id="conflict:hosting-responsibility",
                category="responsibilities",
                statement_a=client_hosting[1],
                statement_b=dev_hosting[1],
                evidence_a=client_hosting[0],
                evidence_b=dev_hosting[0],
                explanation="Both the client and the developer are stated as responsible for handling hosting.",
                resolution_question="Who will handle and maintain hosting — the client or the developer?",
                priority="high",
            )
        )

    # 5. Scope inconsistency ("simple/basic" vs explicit complex/advanced modules)
    simple_match = next(((s, m.group(0)) for s in sentences if (m := _SIMPLE_SCOPE.search(s))), None)
    complex_match = next(((s, m.group(0)) for s in sentences if (m := _COMPLEX_SCOPE.search(s))), None)
    if simple_match and complex_match:
        add(
            ConflictItem(
                id="conflict:scope-complexity",
                category="scope",
                statement_a=simple_match[1],
                statement_b=complex_match[1],
                evidence_a=simple_match[0],
                evidence_b=complex_match[0],
                explanation="The request asks for a simple/basic solution while also mentioning advanced or complex modules.",
                resolution_question="Should the first release include only basic features, or are the advanced/complex modules required in scope?",
                priority="high",
            )
        )

    return conflicts


def _project_types(message: str) -> list[tuple[str, str]]:
    """Return confidently recognised project types with exact evidence."""
    known: list[tuple[str, str]] = []
    explicit: tuple[str, str] | None = None

    # Known canonical categories remain stable. A dashboard/forum mentioned as
    # a component is filtered later when a stronger purpose is present.
    for pattern, label in _PROJECT_TYPES:
        for sentence in split_sentences(message):
            for clause in split_clauses(sentence):
                if pattern.search(clause):
                    if label not in {item[0] for item in known}:
                        known.append((label, sentence))
                    break
            if any(item[0] == label for item in known):
                break

    # An explicit objective supplies a descriptive type for unfamiliar domains.
    for sentence in split_sentences(message):
        candidate = _explicit_goal_project_type(sentence)
        if candidate:
            explicit = candidate
            break

    generic: list[tuple[str, str]] = []
    if not known and not explicit:
        for pattern, label in _GENERIC_PROJECT_TYPES:
            for sentence in split_sentences(message):
                if pattern.search(sentence):
                    generic.append((label, sentence))
                    break
            if generic:
                break

    strong_known = [item for item in known if item[0] not in _GENERIC_PROJECT_LABELS]
    if strong_known:
        found = strong_known
    elif explicit:
        found = [explicit]
    elif known:
        found = known
    else:
        found = generic

    # A forum/dashboard mentioned as a module is not a second overall project
    # type when a stronger application domain has already been identified.
    if len(found) > 1:
        found = [item for item in found if item[0] not in {"Forum", "Dashboard"}]
    return found


def _project_type(message: str) -> tuple[str | None, str | None]:
    """Backward-compatible primary type and evidence accessor."""
    types = _project_types(message)
    return types[0] if types else (None, None)


def _unspecified(present_categories: set[str]) -> list[UnspecifiedItem]:
    """Report every category that has no stated information (evidence unavailable)."""
    return [
        UnspecifiedItem(category=category, note=note)
        for category, note in _UNSPECIFIED_NOTES.items()
        if category not in present_categories
    ]


def _build_summary(
    requirements: list[RequirementItem],
    vague: list[VagueExpression],
    unspecified: list[UnspecifiedItem],
    project_type: str | None,
) -> str:
    """Build a factual summary using only counts and stated facts."""
    if requirements:
        categories = {item.category for item in requirements}
        parts = [
            f"{len(requirements)} explicit requirement(s) extracted "
            f"across {len(categories)} categor{'y' if len(categories) == 1 else 'ies'}."
        ]
    else:
        parts = ["No explicit requirements could be extracted from the request."]

    if project_type:
        parts.append(f"Stated project type: {project_type}.")

    if vague:
        parts.append(f"{len(vague)} vague expression(s) flagged for clarification.")

    if unspecified:
        parts.append(
            f"{len(unspecified)} categor{'y' if len(unspecified) == 1 else 'ies'} "
            "have no stated information."
        )

    return " ".join(parts)


def _validate_coverage(
    message: str,
    requirements: list[RequirementItem],
    vague: list[VagueExpression],
) -> CoverageReport:
    """Audit source representation before the response is marked complete."""
    sentences = split_sentences(message)
    segments: list[str] = []
    segment_sentence: dict[str, str] = {}
    for sentence in sentences:
        for clause in split_clauses(sentence):
            if len(re.findall(r"[A-Za-z]{2,}", clause)) >= 3:
                segments.append(clause)
                segment_sentence[clause] = sentence

    represented: set[str] = set()
    for clause in segments:
        sentence = segment_sentence[clause]
        clause_tokens = _canonical_tokens(clause)
        for item in requirements:
            if item.evidence != sentence:
                continue
            if clause in item.requirement or item.requirement in clause:
                represented.add(clause)
                break
            requirement_tokens = _canonical_tokens(item.requirement)
            overlap = len(clause_tokens & requirement_tokens) / max(1, len(clause_tokens))
            if overlap >= 0.72:
                represented.add(clause)
                break
        else:
            if any(
                expression.evidence == sentence
                and expression.expression.casefold() in clause.casefold()
                for expression in vague
            ):
                represented.add(clause)

    unrepresented = [clause for clause in segments if clause not in represented]
    unsupported = [
        item.requirement for item in requirements
        if item.requirement not in message or item.evidence not in message
    ]

    duplicate_groups: list[list[str]] = []
    seen: set[str] = set()
    for index, item in enumerate(requirements):
        key = f"{item.category}:{' '.join(sorted(_canonical_tokens(item.requirement)))}"
        if key in seen:
            continue
        group = [
            other.requirement
            for other in requirements[index + 1 :]
            if other.category == item.category
            and _canonical_tokens(other.requirement) == _canonical_tokens(item.requirement)
        ]
        if group:
            duplicate_groups.append([item.requirement, *group])
            seen.add(key)

    warnings: list[str] = []
    if unrepresented:
        warnings.append(
            f"{len(unrepresented)} source segment(s) were not represented by an extracted requirement or vague item."
        )
    if unsupported:
        warnings.append("At least one extracted requirement failed exact evidence validation.")
    if duplicate_groups:
        warnings.append("Duplicate requirement candidates remain after semantic deduplication.")

    return CoverageReport(
        status="review_required" if warnings else "complete",
        source_segments=len(segments),
        represented_segments=len(represented),
        unrepresented_segments=unrepresented,
        unsupported_requirements=unsupported,
        duplicate_groups=duplicate_groups,
        warnings=warnings,
    )


# --------------------------------------------------------------------------------------
# Public entry point
# --------------------------------------------------------------------------------------

def analyse(message: str) -> AnalysisResponse:
    """Run the full rule-based analysis pipeline for one client request."""
    requirements = _extract_requirements(message)
    vague = _detect_vague_expressions(message)
    project_type, project_type_evidence = _project_type(message)
    dependencies = _detect_dependencies(message, project_type)
    conflicts = _detect_conflicts(message, requirements)
    coverage = _validate_coverage(message, requirements, vague)
    present_categories = {
        tagged_category
        for item in requirements
        for tagged_category in (item.categories or [item.category])
    }
    unspecified = _unspecified(present_categories)

    warnings: list[str] = []
    if not requirements:
        warnings.append(
            "No explicit requirements were detected — the request may be too short, "
            "too vague, or phrased in a way this rule-based engine does not recognise."
        )
    if conflicts:
        warnings.append(
            f"{len(conflicts)} unresolved conflict(s) detected — confirm both sides with the client before locking requirements."
        )
    warnings.extend(coverage.warnings)

    overview = ProjectOverview(
        project_title=_generate_project_title(message, project_type),
        project_type=project_type,
        project_types=[label for label, _ in _project_types(message)],
        project_type_evidence=project_type_evidence,
        summary=_build_summary(requirements, vague, unspecified, project_type),
    )

    status = ProcessingStatus(
        status="completed",
        requirements_extracted=len(requirements),
        vague_expressions_found=len(vague),
        unspecified_categories=len(unspecified),
        warnings=warnings,
    )

    return AnalysisResponse(
        original_request=message,
        project_overview=overview,
        extracted_requirements=requirements,
        vague_expressions=vague,
        unspecified_information=unspecified,
        processing_status=status,
        dependencies=dependencies,
        conflicts=conflicts,
        coverage=coverage,
    )
