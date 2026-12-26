"""add ai_card_pick_model column

Revision ID: 0007_ai_card_pick_model
Revises: 0006_ai_host_mode
Create Date: 2026-12-25 20:27:00.000000

"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007_ai_card_pick_model"
down_revision: str | Sequence[str] | None = "0006_ai_host_mode"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("gamesession", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "ai_card_pick_model",
                sa.String(),
                nullable=False,
                server_default="google-decisions:gemini-decision-2",
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("gamesession", schema=None) as batch_op:
        batch_op.drop_column("ai_card_pick_model")
