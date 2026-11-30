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
