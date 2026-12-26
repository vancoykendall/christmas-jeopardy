"""add display_font column

Revision ID: 0008_display_font
Revises: 0007_ai_card_pick_model
Create Date: 2026-12-25 23:38:00.000000

"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008_display_font"
down_revision: str | Sequence[str] | None = "0007_ai_card_pick_model"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("gamesession", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "display_font",
                sa.String(),
                nullable=False,
                server_default="festive",
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("gamesession", schema=None) as batch_op:
        batch_op.drop_column("display_font")
