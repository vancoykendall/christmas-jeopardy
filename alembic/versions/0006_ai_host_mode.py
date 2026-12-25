"""add_ai_host_mode

Revision ID: 0006_ai_host_mode
Revises: 0005_word_by_word_mode
Create Date: 2026-12-25 21:15:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0006_ai_host_mode'
down_revision: str | Sequence[str] | None = '0005_word_by_word_mode'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('gamesession', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column('ai_host_enabled', sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.add_column(
            sa.Column('ai_tts_mode', sa.String(), nullable=False, server_default='gemini')
        )
        batch_op.add_column(
            sa.Column(
                'ai_stt_model',
                sa.String(),
                nullable=False,
                server_default='google-gla:gemini-2.5-flash-lite',
            )
        )
        batch_op.add_column(
            sa.Column(
                'ai_judge_model',
                sa.String(),
                nullable=False,
                server_default='google-gla:gemini-2.5-flash-lite',
            )
        )
        batch_op.add_column(
            sa.Column('ai_answer_window_seconds', sa.Integer(), nullable=False, server_default='5')
        )


def downgrade() -> None:
    with op.batch_alter_table('gamesession', schema=None) as batch_op:
        batch_op.drop_column('ai_answer_window_seconds')
        batch_op.drop_column('ai_judge_model')
        batch_op.drop_column('ai_stt_model')
        batch_op.drop_column('ai_tts_mode')
        batch_op.drop_column('ai_host_enabled')
