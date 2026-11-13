from django.contrib import admin

from apps.sync.models import SyncOperation


@admin.register(SyncOperation)
class SyncOperationAdmin(admin.ModelAdmin[SyncOperation]):
    list_display = ("operation_type", "status", "user", "processed_at")
    list_filter = ("operation_type", "status")
    raw_id_fields = ("user",)
