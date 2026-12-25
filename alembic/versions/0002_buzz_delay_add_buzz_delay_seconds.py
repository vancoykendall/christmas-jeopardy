"""add_buzz_delay_seconds

Revision ID: 0002_buzz_delay
Revises: 0001_initial
Create Date: 2026-12-25 00:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0002_buzz_delay'
down_revision: str | Sequence[str] | None = '0001_initial'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('gamesession', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column('buzz_delay_seconds', sa.Integer(), nullable=False, server_default='0')
        )


def downgrade() -> None:
    with op.batch_alter_table('gamesession', schema=None) as batch_op:
        batch_op.drop_column('buzz_delay_seconds')
