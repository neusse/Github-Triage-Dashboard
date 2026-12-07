"""Queue rules shared by the per-repository worker and the cross-repository Today view."""

from __future__ import annotations

ACTIVE = ("queued", "preparing", "running", "gating")
LANDABLE = ("ready", "needs-auth")


def review_candidates(snap: dict) -> list[dict]:
    """Open, non-draft PRs without a clean review of the current head."""
    return [p for p in snap["prs"] if not p["draft"] and not p.get("reviewCurrent")
            and (p.get("statusRole") != "waiting-on-author"
                 or (p.get("lastReview") and not p["lastReview"]["onHead"]))
            and p["stackedOn"] is None]


def has_review_job(jobs: list[dict], pr: dict) -> bool:
    """A review for this exact head is running, drafted, or posted, so starting another is refused."""
    return any(j.get("type", "review") == "review" and j.get("pr") == pr["number"]
               and j.get("head") == pr["head"] and j.get("base") == pr["base"]
               and j.get("status") in ACTIVE + ("done", "posted") for j in jobs)


def _when(value):
    import datetime as dt
    try:
        time = dt.datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    return time if time.tzinfo else time.replace(tzinfo=dt.timezone.utc)


def moot_drafts(jobs: list[dict], snap: dict | None) -> set[str]:
    """Ids of finished drafts whose PR or issue was merged or closed, so there is nothing left to post.

    Snapshots list only open PRs and issues. A draft counts as moot only when a snapshot taken after the draft
    finished no longer lists its target, so a draft for a PR opened since the last snapshot is never hidden."""
    taken = _when((snap or {}).get("generatedAt"))
    if not taken:
        return set()
    open_now = {"pr": {p["number"] for p in snap["prs"]} if isinstance(snap.get("prs"), list) else None,
                "issue": ({i["number"] for i in snap["issues"].get("rows", [])}
                          if isinstance(snap.get("issues"), dict) else None)}
    moot = set()
    for j in jobs:
        if j.get("status") != "done":
            continue
        listed = open_now["pr" if j.get("type", "review") == "review" else "issue"]
        finished = _when(j.get("finished") or j.get("created"))
        if listed is not None and finished and finished < taken and j.get("pr") not in listed:
            moot.add(j["id"])
    return moot
