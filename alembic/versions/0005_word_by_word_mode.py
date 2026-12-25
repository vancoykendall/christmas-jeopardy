"""add_word_by_word_mode

Revision ID: 0005_word_by_word_mode
Revises: 0004_game_events
Create Date: 2026-12-25 21:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0005_word_by_word_mode'
down_revision: str | Sequence[str] | None = '0004_game_events'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('gamesession', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column('question_mode', sa.String(), nullable=False, server_default='standard')
        )
        batch_op.add_column(
            sa.Column('word_reveal_ms', sa.Integer(), nullable=False, server_default='220')
        )


def downgrade() -> None:
    with op.batch_alter_table('gamesession', schema=None) as batch_op:
        batch_op.drop_column('word_reveal_ms')
        batch_op.drop_column('question_mode')
