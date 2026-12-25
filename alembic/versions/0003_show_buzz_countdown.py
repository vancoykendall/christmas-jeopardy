"""add_show_buzz_countdown

Revision ID: 0003_show_buzz_countdown
Revises: 0002_buzz_delay
Create Date: 2026-12-25 04:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0003_show_buzz_countdown'
down_revision: str | Sequence[str] | None = '0002_buzz_delay'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('gamesession', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column('show_buzz_countdown', sa.Boolean(), nullable=False, server_default=sa.text('1'))
        )


def downgrade() -> None:
    with op.batch_alter_table('gamesession', schema=None) as batch_op:
        batch_op.drop_column('show_buzz_countdown')
