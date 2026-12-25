"""add_game_events

Revision ID: 0004_game_events
Revises: 0003_show_buzz_countdown
Create Date: 2026-12-25 18:05:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlmodel.sql import sqltypes

# revision identifiers, used by Alembic.
revision: str = '0004_game_events'
down_revision: str | Sequence[str] | None = '0003_show_buzz_countdown'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'gameevent',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('created_at_ms', sa.Integer(), nullable=False),
        sa.Column('event_type', sqltypes.AutoString(), nullable=False),
        sa.Column('summary', sqltypes.AutoString(), nullable=False),
        sa.Column('card_label', sqltypes.AutoString(), nullable=True),
        sa.Column('player_id', sqltypes.AutoString(), nullable=True),
        sa.Column('player_name', sqltypes.AutoString(), nullable=True),
        sa.Column('player_avatar', sqltypes.AutoString(), nullable=True),
        sa.Column('score_delta', sa.Integer(), nullable=True),
        sa.Column('outcome', sqltypes.AutoString(), nullable=True),
        sa.Column('is_clue_result', sa.Boolean(), nullable=False),
        sa.Column('snapshot_before_json', sqltypes.AutoString(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
    )


def downgrade() -> None:
    op.drop_table('gameevent')
