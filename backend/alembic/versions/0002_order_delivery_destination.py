"""Store the confirmed destination with the order.

Revision ID: 0002
Revises: 0001
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("delivery_destination", JSONB(none_as_null=True)))


def downgrade() -> None:
    op.drop_column("orders", "delivery_destination")
