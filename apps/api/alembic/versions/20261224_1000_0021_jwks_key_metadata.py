"""jwks: optional key metadata columns for Better Auth 1.7

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-24 10:00:00.000000

Better Auth 1.7 reads these columns every time it signs or checks a token.
1.6 ignores them, so this must be live before the web app moves to 1.7.
Existing keys keep NULLs: 1.7 reads the algorithm from the key itself.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("jwks", sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("jwks", sa.Column("alg", sa.Text(), nullable=True))
    op.add_column("jwks", sa.Column("crv", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("jwks", "crv")
    op.drop_column("jwks", "alg")
    op.drop_column("jwks", "expires_at")
