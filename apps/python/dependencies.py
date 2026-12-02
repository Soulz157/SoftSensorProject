from functools import lru_cache


# PI access is per data source: `services.data_source_service.build_pi_client`
# builds a client from the credentials each request carries. There is no
# process-wide PI client any more.


@lru_cache(maxsize=1)
def get_object_store():
    """One object-store client per process.

    Imported lazily on purpose: this module is pulled in by every router, and a
    top-level `minio`/`pyarrow` import would make object storage a hard
    requirement for the PI routes that never touch it.

    Credentials come from `config.settings` (S3_*) only — never hardcoded here,
    this file is in version control.
    """
    from intergrations.object_store import ObjectStore

    return ObjectStore()
