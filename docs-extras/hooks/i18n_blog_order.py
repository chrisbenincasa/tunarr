"""Ensure mkdocs-static-i18n runs on_files before material/blog.

material/blog registers on_files at priority -50 and mkdocs-static-i18n
registers on_files at priority -100. When blog runs first, it binds its View
and Post objects to the original File instances and temporarily marks post
files InclusionLevel.EXCLUDED; i18n then replaces every File with a new
I18nFile clone, severing those references and leaving posts excluded from the
build and missing from blog/index.html.
"""


def on_config(config):
    files_events = config.plugins.events.get("files")
    if files_events:
        files_events.sort(
            key=lambda fn: 0 if "I18n" in getattr(fn, "__qualname__", "") else 1
        )
    return config
