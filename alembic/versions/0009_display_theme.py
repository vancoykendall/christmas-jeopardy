"""add display_theme column

Revision ID: 0009_display_theme
Revises: 0008_display_font
Create Date: 2026-12-27 22:00:00.000000

"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009_display_theme"
down_revision: str | Sequence[str] | None = "0008_display_font"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("gamesession", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "display_theme",
                sa.String(),
                nullable=False,
                server_default="christmas",
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("gamesession", schema=None) as batch_op:
        batch_op.drop_column("display_theme")
