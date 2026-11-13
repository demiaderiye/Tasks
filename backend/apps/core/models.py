from django.db import models


class TimestampedModel(models.Model):
    created_at = models.DateTimeField(auto_now_add=True)
    # Indexed per-model where sync change feeds query it; see apps.sync.
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True
