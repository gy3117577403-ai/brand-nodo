"""Preview endpoint shares the store, never the office recovery file."""
import workspace_drafts

PATH = "/api/preview/draft-recovery"
store = workspace_drafts.store


def serve(handler, wb):
    return workspace_drafts.serve(handler, preview=True)
